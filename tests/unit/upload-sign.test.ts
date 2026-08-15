import { randomBytes } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { createUploadSignHandler } from "../../apps/web/src/server/uploads/sign-handler";

describe("upload signing event boundary", () => {
  it("rejects a cookie issued for another event slug before signing", async () => {
    const issueSignedPut = vi.fn();
    const handler = createUploadSignHandler({
      getUploadSession: async () => ({ eventId: "00000000-0000-4000-8000-000000000001" }),
      getEventBySlug: async () => ({ id: "00000000-0000-4000-8000-000000000002", acceptingUploads: true }),
      issueSignedPut,
      sessionKey: () => randomBytes(32),
      isAllowedUploadType: () => true,
    });

    const response = await handler(new Request("https://album.example/api/uploads/sign", {
      method: "POST",
      body: JSON.stringify({
        eventSlug: "winter-party",
        fileName: "photo.jpg",
        contentType: "image/jpeg",
        sizeBytes: 100,
      }),
    }));

    expect(response.status).toBe(403);
    expect(issueSignedPut).not.toHaveBeenCalled();
  });
});
