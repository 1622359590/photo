import { findPublishedPhotoAsset, getStorageSettings } from "@team-photo/db";
import { createOssAdapter, decryptSecret, masterKeyFromBase64 } from "@team-photo/oss";

import { createPublicImageHandler } from "@/server/public-image-handler";
import { isStrictUuid } from "@/server/uuid";

type RouteContext = { params: Promise<{ photoId: string }> };

export async function HEAD(request: Request, context: RouteContext): Promise<Response> {
  const { photoId } = await context.params;
  if (!isStrictUuid(photoId)) return notFound();
  const variant = new URL(request.url).searchParams.get("variant") === "thumbnail"
    ? "thumbnail"
    : "display";
  return (await findPublishedPhotoAsset(photoId, variant))
    ? new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } })
    : notFound();
}

export const GET = createPublicImageHandler({
  findAsset: findPublishedPhotoAsset,
  async createSigner() {
    const settings = await getStorageSettings();
    if (!settings) return null;
    return createOssAdapter({
      region: settings.region,
      endpoint: settings.endpoint,
      bucket: settings.bucket,
      accessKeyId: settings.accessKeyId,
      accessKeySecret: decryptSecret(
        settings.secretEnvelope,
        masterKeyFromBase64(requiredMasterKey()),
        settings.id,
      ),
    });
  },
});

function requiredMasterKey(): string {
  const encoded = process.env.OSS_MASTER_KEY_B64;
  if (!encoded) throw new Error("OSS_MASTER_KEY_B64 is required");
  return encoded;
}

function notFound(): Response {
  return Response.json({ error: "照片不存在" }, { status: 404 });
}
