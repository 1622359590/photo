import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@team-photo/db", () => ({
  completeJob: async () => false,
  enqueueRejectedUploadCleanup: async () => undefined,
  failJob: async () => false,
}));
vi.mock("@team-photo/oss", () => ({}));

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
};

describe("processLeasedMediaJob", () => {
  it("deletes only the uploaded thumbnail when display upload fails", async () => {
    const uploaded: string[] = [];
    const deleted: string[] = [];
    await processLeasedMediaJob(job, "worker-a", {
      loadStorage: async () => ({ storageSettingsId: "settings-id", adapter: {
        get: async () => Buffer.from("original"),
        put: async (key: string) => {
          uploaded.push(key);
          if (key.endsWith("display.jpg")) throw new Error("display upload failed");
        },
        delete: async (key: string) => { deleted.push(key); },
      } }),
      derive: async () => ({ ...(await derivativeFiles()), width: 800, height: 600 }),
      complete: async () => true,
      fail: async () => true,
      enqueueCleanup: async () => undefined,
    });

    expect(uploaded).toEqual(["derived/event-id/photo-id/thumb.jpg", "derived/event-id/photo-id/display.jpg"]);
    expect(deleted).toEqual(["derived/event-id/photo-id/thumb.jpg"]);
  });

  it("compensates both uploaded derivatives and enqueues only an exact key whose delete fails", async () => {
    const deleted: string[] = [];
    const queued: { objectKey: string; storageSettingsId: string; safeError: string }[] = [];
    await processLeasedMediaJob(job, "worker-a", {
      loadStorage: async () => ({ storageSettingsId: "settings-id", adapter: {
        get: async () => Buffer.from("original"),
        put: async () => undefined,
        delete: async (key: string) => {
          deleted.push(key);
          if (key.endsWith("thumb.jpg")) throw new Error("delete thumbnail failed");
        },
      } }),
      derive: async () => ({ ...(await derivativeFiles()), width: 800, height: 600 }),
      complete: async () => false,
      fail: async () => true,
      enqueueCleanup: async (input) => { queued.push(input); },
    });

    expect(deleted).toEqual(["derived/event-id/photo-id/thumb.jpg", "derived/event-id/photo-id/display.jpg"]);
    expect(queued).toEqual([{
      objectKey: "derived/event-id/photo-id/thumb.jpg",
      storageSettingsId: "settings-id",
      safeError: "派生照片清理失败，将稍后重试",
    }]);
  });
});
