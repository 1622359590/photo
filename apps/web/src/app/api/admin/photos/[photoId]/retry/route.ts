import { findPhotoOriginal, retryPhotoJob } from "@team-photo/db";
import { NextResponse } from "next/server";

import { requireAdmin } from "@/server/auth/require-admin";
import { isStrictUuid } from "@/server/uuid";

type RouteContext = { params: Promise<{ photoId: string }> };

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  await requireAdmin();
  const { photoId } = await context.params;
  if (!isStrictUuid(photoId)) return NextResponse.json({ error: "照片当前无法重新处理" }, { status: 404 });
  const photo = await findPhotoOriginal(photoId);
  if (!photo || !(await retryPhotoJob(photoId))) {
    return NextResponse.json({ error: "照片当前无法重新处理" }, { status: 404 });
  }
  if (isFormRequest(request)) {
    return NextResponse.redirect(new URL(`/admin/events/${photo.eventId}/photos`, request.url), 303);
  }
  return NextResponse.json({ ok: true });
}

function isFormRequest(request: Request): boolean {
  return request.headers.get("content-type")?.includes("application/x-www-form-urlencoded") ?? false;
}
