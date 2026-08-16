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
      getEventBySlug: async () => ({ id: "00000000-0000-4000-8000-000000000001" }),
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
      eventSlug: "summer-party",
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

  it("queues cleanup for an authenticated object whose valid receipt has expired", async () => {
    const key = randomBytes(32);
    const enqueueRejectedCleanup = vi.fn().mockResolvedValue(undefined);
    const createPhotoAfterUpload = vi.fn();
    const handler = createCompleteUploadHandler({
      getUploadSession: async () => ({ eventId: "00000000-0000-4000-8000-000000000001" }),
      getEventBySlug: async () => ({ id: "00000000-0000-4000-8000-000000000001" }),
      sessionKey: () => key,
      now: () => new Date("2026-08-15T00:16:00.000Z"),
      getStorageSettings: async () => ({ id: "00000000-0000-4000-8000-000000000002", maxFileBytes: 100 }),
      createAdapter: () => ({
        head: vi.fn(),
        delete: vi.fn(),
      }),
      enqueueRejectedCleanup,
      createPhotoAfterUpload,
      isAllowedUploadType: () => true,
    });
    const body = {
      eventSlug: "summer-party",
      objectKey: "originals/00000000-0000-4000-8000-000000000001/upload/source",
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

    const response = await handler(new Request("https://album.example/api/uploads/complete", {
      method: "POST",
      body: JSON.stringify({ ...body, receipt }),
    }));

    expect(response.status).toBe(403);
    expect(enqueueRejectedCleanup).toHaveBeenCalledWith({
      objectKey: body.objectKey,
      storageSettingsId: "00000000-0000-4000-8000-000000000002",
      safeError: "expired signed upload receipt",
    });
    expect(createPhotoAfterUpload).not.toHaveBeenCalled();
  });

  it("rejects an invalid receipt before looking up an event", async () => {
    const key = randomBytes(32);
    const createPhotoAfterUpload = vi.fn();
    const getUploadSession = vi.fn().mockResolvedValue({ eventId: "00000000-0000-4000-8000-000000000001" });
    const getEventBySlug = vi.fn().mockResolvedValue({ id: "00000000-0000-4000-8000-000000000002" });
    const handler = createCompleteUploadHandler({
      getUploadSession,
      getEventBySlug,
      sessionKey: () => key,
      getStorageSettings: vi.fn(),
      createAdapter: vi.fn(),
      enqueueRejectedCleanup: vi.fn(),
      createPhotoAfterUpload,
      isAllowedUploadType: () => true,
    });

    const response = await handler(new Request("https://album.example/api/uploads/complete", {
      method: "POST",
      body: JSON.stringify({
        eventSlug: "winter-party",
        objectKey: "originals/event/upload/source",
        fileName: "photo.jpg",
        contentType: "image/jpeg",
        sizeBytes: 100,
        expiresAt: "2026-08-15T00:15:00.000Z",
        receipt: "signed-receipt",
      }),
    }));

    expect(response.status).toBe(403);
    expect(getUploadSession).toHaveBeenCalledWith("winter-party");
    expect(getEventBySlug).not.toHaveBeenCalled();
    expect(createPhotoAfterUpload).not.toHaveBeenCalled();
  });

  it("queues the authenticated object when its event disappeared after signing", async () => {
    const key = randomBytes(32);
    const enqueueRejectedCleanup = vi.fn().mockResolvedValue(undefined);
    const body = {
      eventSlug: "deleted-party",
      objectKey: "originals/deleted-event/upload/source",
      fileName: "photo.jpg",
      contentType: "image/jpeg",
      sizeBytes: 100,
      expiresAt: "2026-08-15T00:15:00.000Z",
    };
    const handler = createCompleteUploadHandler({
      getUploadSession: async () => ({ eventId: "00000000-0000-4000-8000-000000000001" }),
      getEventBySlug: async () => null,
      sessionKey: () => key,
      now: () => new Date("2026-08-15T00:00:00.000Z"),
      getStorageSettings: async () => ({ id: "00000000-0000-4000-8000-000000000002", maxFileBytes: 100 }),
      createAdapter: vi.fn(),
      enqueueRejectedCleanup,
      createPhotoAfterUpload: vi.fn(),
      isAllowedUploadType: () => true,
    });

    const response = await handler(new Request("https://album.example/api/uploads/complete", {
      method: "POST",
      body: JSON.stringify({
        ...body,
        receipt: createUploadReceipt({ ...body, eventId: "00000000-0000-4000-8000-000000000001", key }),
      }),
    }));

    expect(response.status).toBe(409);
    expect(enqueueRejectedCleanup).toHaveBeenCalledWith({
      objectKey: body.objectKey,
      storageSettingsId: "00000000-0000-4000-8000-000000000002",
      safeError: "event unavailable after signed upload",
    });
  });

  it("queues the object when the event is deleted between validation and photo creation", async () => {
    const key = randomBytes(32);
    const enqueueRejectedCleanup = vi.fn().mockResolvedValue(undefined);
    const body = {
      eventSlug: "closing-party",
      objectKey: "originals/closing-event/upload/source",
      fileName: "photo.jpg",
      contentType: "image/jpeg",
      sizeBytes: 100,
      expiresAt: "2026-08-15T00:15:00.000Z",
    };
    const handler = createCompleteUploadHandler({
      getUploadSession: async () => ({ eventId: "00000000-0000-4000-8000-000000000001" }),
      getEventBySlug: async () => ({ id: "00000000-0000-4000-8000-000000000001" }),
      sessionKey: () => key,
      now: () => new Date("2026-08-15T00:00:00.000Z"),
      getStorageSettings: async () => ({ id: "00000000-0000-4000-8000-000000000002", maxFileBytes: 100 }),
      createAdapter: () => ({
        head: async () => ({ res: { headers: { "content-length": "100", "content-type": "image/jpeg" } } }),
        delete: vi.fn(),
      }),
      enqueueRejectedCleanup,
      createPhotoAfterUpload: vi.fn().mockResolvedValue(null),
      isAllowedUploadType: () => true,
    });

    const response = await handler(new Request("https://album.example/api/uploads/complete", {
      method: "POST",
      body: JSON.stringify({
        ...body,
        receipt: createUploadReceipt({ ...body, eventId: "00000000-0000-4000-8000-000000000001", key }),
      }),
    }));

    expect(response.status).toBe(409);
    expect(enqueueRejectedCleanup).toHaveBeenCalledWith({
      objectKey: body.objectKey,
      storageSettingsId: "00000000-0000-4000-8000-000000000002",
      safeError: "event unavailable during upload completion",
    });
  });
});
