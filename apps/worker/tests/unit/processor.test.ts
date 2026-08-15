import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@team-photo/db/node", () => ({
  completeJob: async () => false,
  enqueueRejectedUploadCleanup: async () => undefined,
  failJob: async () => false,
}));
vi.mock("@team-photo/oss/node", () => ({}));

import { processLeasedMediaJob } from "../../src/processor";

const temporaryDirectories: string[] = [];

async function derivativeFiles(): Promise<{ thumbnailPath: string; displayPath: string }> {
  const directory = await mkdtemp(join(tmpdir(), "team-photo-processor-test-"));
  temporaryDirectories.push(directory);
  const thumbnailPath = join(directory, "thumb.jpg");
  const displayPath = join(directory, "display.jpg");
  await writeFile(thumbnailPath, "thumbnail");
  await writeFile(displayPath, "display");
  return { thumbnailPath, displayPath };
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const job = {
  id: "job-id",
  eventId: "event-id",
  photoId: "photo-id",
  originalKey: "originals/event-id/photo-id.jpg",
  originalContentType: "image/jpeg",
  attempts: 1,
};

describe("processLeasedMediaJob", () => {
  it("streams an extensionless HEIC original to disk with a MIME-derived extension", async () => {
    let downloadedPath = "";
    let derivedPath = "";
    await processLeasedMediaJob(
      { ...job, originalKey: "originals/event-id/upload-id/source", originalContentType: "image/heic" },
      "worker-a",
      {
        loadStorage: async () => ({ storageSettingsId: "settings-id", adapter: {
          getToFile: async (_key: string, destinationPath: string) => {
            downloadedPath = destinationPath;
            await writeFile(destinationPath, "heic-original");
          },
          put: async () => undefined,
          delete: async () => undefined,
        } }),
        derive: async (inputPath: string) => {
          derivedPath = inputPath;
          return { ...(await derivativeFiles()), width: 64, height: 48 };
        },
        attemptDiscriminator: () => "heic-token",
        complete: async () => true,
        fail: async () => true,
        enqueueCleanup: async () => undefined,
      },
    );

    expect(downloadedPath).toMatch(/original\.heic$/);
    expect(derivedPath).toBe(downloadedPath);
  });

  it("keeps the re-leased winner's objects when stale compensation and durable cleanup run later", async () => {
    const objects = new Set<string>();
    const cleanupQueue: string[] = [];
    let published: { thumbnailKey: string; displayKey: string } | undefined;
    let failFirstCompensationDelete = true;
    let releaseAAtCompletion: (() => void) | undefined;
    const aAtCompletion = new Promise<void>((resolve) => { releaseAAtCompletion = resolve; });
    let releaseBPublished: (() => void) | undefined;
    const bPublished = new Promise<void>((resolve) => { releaseBPublished = resolve; });
    const attemptTokens = ["a-token", "b-token"];
    const adapter = {
      getToFile: async (_key: string, destinationPath: string) => writeFile(destinationPath, "original"),
      put: async (key: string) => { objects.add(key); },
      delete: async (key: string) => {
        if (failFirstCompensationDelete) {
          failFirstCompensationDelete = false;
          throw new Error("temporary delete failure");
        }
        objects.delete(key);
      },
    };
    const dependencies = {
      loadStorage: async () => ({ storageSettingsId: "settings-id", adapter }),
      derive: async () => ({ ...(await derivativeFiles()), width: 800, height: 600 }),
      attemptDiscriminator: () => attemptTokens.shift()!,
      complete: async (_jobId: string, leaseOwner: string, result: { thumbnailKey: string; displayKey: string }) => {
        if (leaseOwner === "worker-a") {
          releaseAAtCompletion?.();
          await bPublished;
          return false;
        }
        published = result;
        releaseBPublished?.();
        return true;
      },
      fail: async () => false,
      enqueueCleanup: async ({ objectKey }: { objectKey: string }) => { cleanupQueue.push(objectKey); },
    };

    const staleWork = processLeasedMediaJob(job, "worker-a", dependencies);
    await aAtCompletion;
    await processLeasedMediaJob({ ...job, attempts: 2 }, "worker-b", dependencies);
    await staleWork;

    expect(published).toMatchObject({
      thumbnailKey: "derived/event-id/photo-id/attempt-2-b-token/thumb.jpg",
      displayKey: "derived/event-id/photo-id/attempt-2-b-token/display.jpg",
    });
    expect(cleanupQueue).toEqual(["derived/event-id/photo-id/attempt-1-a-token/thumb.jpg"]);
    for (const objectKey of cleanupQueue) objects.delete(objectKey);
    expect([...objects].sort()).toEqual([
      "derived/event-id/photo-id/attempt-2-b-token/display.jpg",
      "derived/event-id/photo-id/attempt-2-b-token/thumb.jpg",
    ]);
  });

  it("deletes only the uploaded thumbnail when display upload fails", async () => {
    const uploaded: string[] = [];
    const deleted: string[] = [];
    await processLeasedMediaJob(job, "worker-a", {
      loadStorage: async () => ({ storageSettingsId: "settings-id", adapter: {
        getToFile: async (_key: string, destinationPath: string) => writeFile(destinationPath, "original"),
        put: async (key: string) => {
          uploaded.push(key);
          if (key.endsWith("display.jpg")) throw new Error("display upload failed");
        },
        delete: async (key: string) => { deleted.push(key); },
      } }),
      derive: async () => ({ ...(await derivativeFiles()), width: 800, height: 600 }),
      attemptDiscriminator: () => "upload-failure-token",
      complete: async () => true,
      fail: async () => true,
      enqueueCleanup: async () => undefined,
    });

    expect(uploaded).toEqual([
      "derived/event-id/photo-id/attempt-1-upload-failure-token/thumb.jpg",
      "derived/event-id/photo-id/attempt-1-upload-failure-token/display.jpg",
    ]);
    expect(deleted).toEqual(["derived/event-id/photo-id/attempt-1-upload-failure-token/thumb.jpg"]);
  });

  it("compensates both uploaded derivatives and enqueues only an exact key whose delete fails", async () => {
    const deleted: string[] = [];
    const queued: { objectKey: string; storageSettingsId: string; safeError: string }[] = [];
    await processLeasedMediaJob(job, "worker-a", {
      loadStorage: async () => ({ storageSettingsId: "settings-id", adapter: {
        getToFile: async (_key: string, destinationPath: string) => writeFile(destinationPath, "original"),
        put: async () => undefined,
        delete: async (key: string) => {
          deleted.push(key);
          if (key.endsWith("thumb.jpg")) throw new Error("delete thumbnail failed");
        },
      } }),
      derive: async () => ({ ...(await derivativeFiles()), width: 800, height: 600 }),
      attemptDiscriminator: () => "completion-failure-token",
      complete: async () => false,
      fail: async () => true,
      enqueueCleanup: async (input) => { queued.push(input); },
    });

    expect(deleted).toEqual([
      "derived/event-id/photo-id/attempt-1-completion-failure-token/thumb.jpg",
      "derived/event-id/photo-id/attempt-1-completion-failure-token/display.jpg",
    ]);
    expect(queued).toEqual([{
      objectKey: "derived/event-id/photo-id/attempt-1-completion-failure-token/thumb.jpg",
      storageSettingsId: "settings-id",
      safeError: "派生照片清理失败，将稍后重试",
    }]);
  });
});
