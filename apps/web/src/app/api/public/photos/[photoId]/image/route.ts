import { findPublishedPhotoAsset, getStorageSettings } from "@team-photo/db";
import { createOssAdapter, decryptSecret, masterKeyFromBase64 } from "@team-photo/oss";
import { NextResponse } from "next/server";

type RouteContext = { params: Promise<{ photoId: string }> };

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const { photoId } = await context.params;
  const variant = new URL(request.url).searchParams.get("variant") === "thumbnail"
    ? "thumbnail"
    : "display";
  if (!(await findPublishedPhotoAsset(photoId, variant))) return notFound();
  const settings = await getStorageSettings();
  if (!settings) return notFound();
  const adapter = createOssAdapter({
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
  const currentPhoto = await findPublishedPhotoAsset(photoId, variant);
  if (!currentPhoto) return notFound();
  const signed = await adapter.signGet({
    objectKey: currentPhoto.objectKey,
    expiresAt: new Date(Date.now() + 600_000),
  });
  return NextResponse.redirect(signed.url, { status: 307 });
}

function requiredMasterKey(): string {
  const encoded = process.env.OSS_MASTER_KEY_B64;
  if (!encoded) throw new Error("OSS_MASTER_KEY_B64 is required");
  return encoded;
}

function notFound(): Response {
  return NextResponse.json({ error: "照片不存在" }, { status: 404 });
}
