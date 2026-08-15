import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  createUploadUrls,
  rotateUploadToken,
  uploadSessionCookieName,
  uploadSessionKeyFromBase64,
  verifyUploadToken,
} from "../../apps/web/src/server/uploads/token";

type TokenRow = { eventId: string; tokenHash: string };

function createTokenStore() {
  const rows = new Map<string, TokenRow>();
  return {
    rows,
    async rotate(eventId: string, tokenHash: string) {
      rows.set(eventId, { eventId, tokenHash });
    },
    async find(eventId: string) {
      return rows.get(eventId) ?? null;
    },
  };
}

describe("event upload tokens", () => {
  it("stores only a SHA-256 digest and invalidates the prior token on rotation", async () => {
    // This catches a rotation that stores raw bearer values or leaves old values valid.
    const store = createTokenStore();

    const first = await rotateUploadToken("event-1", store);
    expect(store.rows.get("event-1")?.tokenHash).toBe(
      createHash("sha256").update(first).digest("hex"),
    );
    expect(JSON.stringify([...store.rows.values()])).not.toContain(first);
    expect(await verifyUploadToken("event-1", first, store)).toBe(true);

    const second = await rotateUploadToken("event-1", store);
    expect(second).not.toBe(first);
    expect(await verifyUploadToken("event-1", first, store)).toBe(false);
    expect(await verifyUploadToken("event-1", second, store)).toBe(true);
  });

  it("keeps the public URL token-free while the staff upload URL uses a fragment", () => {
    // This catches leaking the token to the public address or server request path.
    expect(
      createUploadUrls({ origin: "https://album.example", eventSlug: "summer", token: "raw-token" }),
    ).toEqual({
      publicUrl: "https://album.example/a/summer",
      uploadUrl: "https://album.example/u/summer#token=raw-token",
    });
  });

  it("uses a different HttpOnly upload-session cookie name for each event slug", () => {
    expect(uploadSessionCookieName("summer-party")).toBe(
      "team_photo_upload_session_summer-party",
    );
    expect(uploadSessionCookieName("winter-party")).toBe(
      "team_photo_upload_session_winter-party",
    );
  });

  it("rejects non-canonical Base64 session keys even when Node can decode 32 bytes", () => {
    const canonical = Buffer.alloc(32, 9).toString("base64");
    expect(uploadSessionKeyFromBase64(canonical)).toEqual(Buffer.alloc(32, 9));
    expect(() => uploadSessionKeyFromBase64(`${canonical}\n`)).toThrow("canonical Base64");
    expect(() => uploadSessionKeyFromBase64(canonical.replace(/=+$/, ""))).toThrow(
      "canonical Base64",
    );
  });
});
