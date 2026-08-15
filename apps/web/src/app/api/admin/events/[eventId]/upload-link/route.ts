import { getEventById, findUploadTokenHash, saveUploadTokenHash } from "@team-photo/db";
import QRCode from "qrcode";
import { NextResponse } from "next/server";

import { requireAdmin } from "@/server/auth/require-admin";
import { createUploadUrls, rotateUploadToken } from "@/server/uploads/token";

type RouteContext = { params: Promise<{ eventId: string }> };

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  await requireAdmin();
  const { eventId } = await context.params;
  const event = await getEventById(eventId);
  if (!event) return NextResponse.json({ error: "活动不存在" }, { status: 404 });

  const token = await rotateUploadToken(event.id, {
    rotate: saveUploadTokenHash,
    find: findUploadTokenHash,
  });
  const urls = createUploadUrls({
    origin: new URL(request.url).origin,
    eventSlug: event.slug,
    token,
  });
  return NextResponse.json({
    ...urls,
    publicQrCode: await QRCode.toDataURL(urls.publicUrl),
    uploadQrCode: await QRCode.toDataURL(urls.uploadUrl),
  });
}
