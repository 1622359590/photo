import { describe, expect, it, vi } from "vitest";

import { createPhotoAfterUpload } from "../../packages/db/src/repositories/photos";

describe("photo upload event fence", () => {
  it("does not create a photo when the signed event was deleted or renamed", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("FROM events") && sql.includes("FOR UPDATE")) return { rows: [] };
      throw new Error(`unexpected query: ${sql}`);
    });

    const photo = await createPhotoAfterUpload({
      eventId: "00000000-0000-4000-8000-000000000001",
      eventSlug: "deleted-party",
      originalKey: "originals/event/upload/source",
      originalName: "photo.jpg",
      originalContentType: "image/jpeg",
      originalSizeBytes: 100,
    }, { query } as never);

    expect(photo).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
  });
});
