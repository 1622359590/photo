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

  it.each([
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
  ])("accepts the standard upload type %s", async (contentType) => {
    const issueSignedPut = createIssuer();

    await expect(
      issueSignedPut({
        eventId: "event-1",
        fileName: `camera.${contentType.slice("image/".length)}`,
        contentType,
        sizeBytes: 10_000,
      }),
    ).resolves.toMatchObject({ headers: { "Content-Type": contentType } });
  });

  it.each([
    ["camera.dng", "image/x-adobe-dng"],
    ["camera.cr2", "image/x-canon-cr2"],
    ["camera.nef", "image/x-nikon-nef"],
    ["camera.arw", "image/x-sony-arw"],
    ["camera.DNG", "application/octet-stream"],
    ["camera.CR2", "application/octet-stream"],
    ["camera.NEF", "application/octet-stream"],
    ["camera.ARW", "application/octet-stream"],
  ])("accepts deliberate RAW upload combination %s / %s", async (fileName, contentType) => {
    const issueSignedPut = createIssuer();

    await expect(
      issueSignedPut({
        eventId: "event-1",
        fileName,
        contentType,
        sizeBytes: 10_000,
      }),
    ).resolves.toMatchObject({ headers: { "Content-Type": contentType } });
  });

  it("rejects text/html before signing", async () => {
    const issueSignedPut = createIssuer();

    await expect(
      issueSignedPut({
        eventId: "event-1",
        fileName: "payload.html",
        contentType: "text/html",
        sizeBytes: 10_000,
      }),
    ).rejects.toThrow("不支持的文件类型");
  });

  it("rejects arbitrary executable octet-stream uploads before signing", async () => {
    const issueSignedPut = createIssuer();

    await expect(
      issueSignedPut({
        eventId: "event-1",
        fileName: "payload.exe",
        contentType: "application/octet-stream",
        sizeBytes: 10_000,
      }),
    ).rejects.toThrow("不支持的文件类型");
  });
});
