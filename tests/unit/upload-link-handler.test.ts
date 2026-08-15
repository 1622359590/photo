import { describe, expect, it } from "vitest";

import { createUploadLinkHandler } from "../../apps/web/src/server/uploads/upload-link-handler";

describe("upload QR configuration state", () => {
  it("uses APP_ORIGIN, reveals a raw token only on rotation, and reports configured state after reload", async () => {
    let configured = false;
    const handler = createUploadLinkHandler({
      requireAdmin: async () => undefined,
      getEventById: async () => ({ id: "event-1", slug: "summer-party" }),
      hasUploadToken: async () => configured,
      rotateUploadToken: async () => {
        configured = true;
        return "one-time-raw-token";
      },
      origin: () => "https://album.example.test",
      toQrDataUrl: async (value) => `data:image/png;base64,${Buffer.from(value).toString("base64")}`,
    });
    const context = { params: Promise.resolve({ eventId: "event-1" }) };

    const before = await handler.GET(new Request("https://attacker.invalid/api/admin/events/event-1/upload-link"), context);
    expect(await before.json()).toEqual({
      configured: false,
      publicUrl: "https://album.example.test/a/summer-party",
      publicQrCode: expect.stringMatching(/^data:image\/png/),
    });

    const rotated = await handler.POST(new Request("https://attacker.invalid/api/admin/events/event-1/upload-link"), context);
    const rotationPayload = await rotated.json();
    expect(rotationPayload).toMatchObject({
      configured: true,
      publicUrl: "https://album.example.test/a/summer-party",
      uploadUrl: "https://album.example.test/u/summer-party#token=one-time-raw-token",
    });

    const afterReload = await handler.GET(new Request("https://attacker.invalid/api/admin/events/event-1/upload-link"), context);
    const reloadedPayload = await afterReload.json();
    expect(reloadedPayload).toMatchObject({ configured: true, publicUrl: "https://album.example.test/a/summer-party" });
    expect(JSON.stringify(reloadedPayload)).not.toContain("one-time-raw-token");
    expect(reloadedPayload).not.toHaveProperty("uploadUrl");
    expect(reloadedPayload).not.toHaveProperty("uploadQrCode");
  });
});
