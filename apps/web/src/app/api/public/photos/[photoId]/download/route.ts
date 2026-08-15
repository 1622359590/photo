import { findDownloadablePublicPhoto, getStorageSettings } from "@team-photo/db";
import { createOssAdapter, decryptSecret, masterKeyFromBase64 } from "@team-photo/oss";
import { NextResponse } from "next/server";

type RouteContext = { params: Promise<{ photoId: string }> };

export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  const { photoId } = await context.params;
  if (!(await findDownloadablePublicPhoto(photoId))) return notFound();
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
  const currentPhoto = await findDownloadablePublicPhoto(photoId);
  if (!currentPhoto) return notFound();
  const disposition = contentDisposition(currentPhoto.originalName);
  const signed = await adapter.signGet({
    objectKey: currentPhoto.objectKey,
    expiresAt: new Date(Date.now() + 120_000),
    responseContentDisposition: disposition,
  });
  return NextResponse.redirect(signed.url, {
    status: 307,
    headers: { "Content-Disposition": disposition },
  });
}

function contentDisposition(fileName: string): string {
  return `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

function requiredMasterKey(): string {
  const encoded = process.env.OSS_MASTER_KEY_B64;
  if (!encoded) throw new Error("OSS_MASTER_KEY_B64 is required");
  return encoded;
}

function notFound(): Response {
  return NextResponse.json({ error: "照片不存在" }, { status: 404 });
}
