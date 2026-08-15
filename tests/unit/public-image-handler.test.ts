import { expect, it, vi } from "vitest";

import { createPublicImageHandler } from "../../apps/web/src/server/public-image-handler";

it("does not sign when a photo becomes ineligible between the two reads", async () => {
  const findAsset = vi
    .fn()
    .mockResolvedValueOnce({ objectKey: "derived/attempt-1/display.jpg", originalName: "photo.jpg" })
    .mockResolvedValueOnce(null);
  const signGet = vi.fn().mockResolvedValue({ url: "https://signed.invalid/image" });
  const handler = createPublicImageHandler({
    findAsset,
    createSigner: vi.fn().mockResolvedValue({ signGet }),
  });

  const response = await handler(
    new Request("http://localhost/api/public/photos/11111111-1111-4111-8111-111111111111/image?variant=display"),
    { params: Promise.resolve({ photoId: "11111111-1111-4111-8111-111111111111" }) },
  );

  expect(response.status).toBe(404);
  expect(findAsset).toHaveBeenCalledTimes(2);
  expect(signGet).not.toHaveBeenCalled();
});

it("returns 404 for a malformed photo UUID without querying PostgreSQL", async () => {
  const findAsset = vi.fn();
  const handler = createPublicImageHandler({
    findAsset,
    createSigner: vi.fn(),
  });

  const response = await handler(
    new Request("http://localhost/api/public/photos/not-a-uuid/image?variant=display"),
    { params: Promise.resolve({ photoId: "not-a-uuid" }) },
  );

  expect(response.status).toBe(404);
  expect(findAsset).not.toHaveBeenCalled();
});
