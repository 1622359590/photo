import { describe, expect, it } from "vitest";

import { createSignedPutIssuer } from "../../src/signed-put";

const fixedNow = new Date("2026-08-15T00:00:00.000Z");
const generatedId = "11111111-1111-4111-8111-111111111111";

function createIssuer({
  acceptingUploads = true,
  maxFileBytes = 500_000_000,
}: {
  acceptingUploads?: boolean;
  maxFileBytes?: number;
} = {}) {
  const signPut = async ({
    objectKey,
    headers,
    expiresAt,
  }: {
    objectKey: string;
    headers: Record<string, string>;
    expiresAt: Date;
  }) => ({
    url: `https://team-photo.oss.test/${objectKey}?signature=redacted`,
    headers,
    expiresAt,
  });

  return createSignedPutIssuer({
    now: () => fixedNow,
    randomUUID: () => generatedId,
    getEventById: async () => ({ id: "event-1", acceptingUploads }),
    getStorageSettings: async () => ({ maxFileBytes }),
    signPut,
  });
}

describe("signed direct PUT issuance", () => {
  it("issues a 15-minute, content-type-bound PUT for a server-generated source key", async () => {
    const issueSignedPut = createIssuer();

    const signed = await issueSignedPut({
      eventId: "event-1",
      fileName: "camera upload.jpg",
      contentType: "image/jpeg",
      sizeBytes: 10_000,
    });

    expect(signed.objectKey).toBe(`originals/event-1/${generatedId}/source`);
    expect(signed.url).toContain(signed.objectKey);
    expect(signed.headers).toEqual({ "Content-Type": "image/jpeg" });
    expect(signed.expiresAt).toBe("2026-08-15T00:15:00.000Z");
  });

  it("rejects a file above the configured maximum before signing", async () => {
    const issueSignedPut = createIssuer({ maxFileBytes: 100 });

    await expect(
      issueSignedPut({
        eventId: "event-1",
        fileName: "too-large.jpg",
        contentType: "image/jpeg",
        sizeBytes: 101,
      }),
    ).rejects.toThrow("文件超过存储设置的大小上限");
  });

  it("rejects signing while the event has paused uploads", async () => {
    const issueSignedPut = createIssuer({ acceptingUploads: false });

    await expect(
      issueSignedPut({
        eventId: "event-1",
        fileName: "camera upload.jpg",
        contentType: "image/jpeg",
        sizeBytes: 10_000,
      }),
    ).rejects.toThrow("当前活动已暂停上传");
  });
});
