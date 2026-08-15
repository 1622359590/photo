import { randomBytes } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { createUploadReceipt } from "../../apps/web/src/server/uploads/token";
import { createCompleteUploadHandler } from "../../apps/web/src/server/uploads/complete-handler";

describe("rejected upload completion", () => {
  it("attempts immediate deletion, queues a failed cleanup once, and never creates a photo", async () => {
    // This catches a rejected object being retained without a durable cleanup row or photo/job write.
    const key = randomBytes(32);
    const queued = new Map<string, { storageSettingsId: string; attempts: number }>();
    const deleteObject = vi.fn().mockRejectedValue(new Error("temporary OSS outage"));
    const createPhotoAfterUpload = vi.fn();
    const handler = createCompleteUploadHandler({
      getUploadSession: async () => ({ eventId: "00000000-0000-4000-8000-000000000001" }),
      sessionKey: () => key,
      now: () => new Date("2026-08-15T00:00:00.000Z"),
      getStorageSettings: async () => ({ id: "00000000-0000-4000-8000-000000000002", maxFileBytes: 100 }),
      createAdapter: () => ({
        head: async () => ({ res: { headers: { "content-length": "101", "content-type": "image/jpeg" } } }),
        delete: deleteObject,
      }),
      enqueueRejectedCleanup: async ({ objectKey, storageSettingsId }) => {
        const existing = queued.get(objectKey);
        queued.set(objectKey, { storageSettingsId, attempts: (existing?.attempts ?? 0) + 1 });
      },
      createPhotoAfterUpload,
      isAllowedUploadType: () => true,
    });
    const body = {
      objectKey: "originals/event-1/object/source",
      fileName: "photo.jpg",
      contentType: "image/jpeg",
      sizeBytes: 100,
      expiresAt: "2026-08-15T00:15:00.000Z",
    };
    const receipt = createUploadReceipt({
      ...body,
      eventId: "00000000-0000-4000-8000-000000000001",
      key,
    });

    expect((await handler(new Request("https://album.example/api/uploads/complete", { method: "POST", body: JSON.stringify({ ...body, receipt }) }))).status).toBe(400);
    expect((await handler(new Request("https://album.example/api/uploads/complete", { method: "POST", body: JSON.stringify({ ...body, receipt }) }))).status).toBe(400);
    expect(deleteObject).toHaveBeenCalledTimes(2);
    expect(queued).toEqual(
      new Map([[body.objectKey, { storageSettingsId: "00000000-0000-4000-8000-000000000002", attempts: 2 }]]),
    );
    expect(createPhotoAfterUpload).not.toHaveBeenCalled();
  });
});
