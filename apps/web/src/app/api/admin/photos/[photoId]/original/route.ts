import { findPhotoOriginal, getStorageSettings } from "@team-photo/db";
import { createOssAdapter, decryptSecret, masterKeyFromBase64 } from "@team-photo/oss";
import { NextResponse } from "next/server";

import { requireAdmin } from "@/server/auth/require-admin";

type RouteContext = { params: Promise<{ photoId: string }> };

export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  await requireAdmin();
  const { photoId } = await context.params;
  const photo = await findPhotoOriginal(photoId);
  if (!photo) return NextResponse.json({ error: "照片不存在" }, { status: 404 });
  const settings = await getStorageSettings();
  if (!settings) return NextResponse.json({ error: "尚未配置对象存储" }, { status: 400 });
  const adapter = createOssAdapter({
    region: settings.region,
    endpoint: settings.endpoint,
    bucket: settings.bucket,
    accessKeyId: settings.accessKeyId,
    accessKeySecret: decryptSecret(settings.secretEnvelope, masterKey(), settings.id),
  });
  const signed = await adapter.signGet({
    objectKey: photo.originalKey,
    expiresAt: new Date(Date.now() + 120_000),
  });
  return NextResponse.redirect(signed.url);
}

function masterKey(): Buffer {
  const encoded = process.env.OSS_MASTER_KEY_B64;
  if (!encoded) throw new Error("OSS_MASTER_KEY_B64 is required");
  return masterKeyFromBase64(encoded);
}
