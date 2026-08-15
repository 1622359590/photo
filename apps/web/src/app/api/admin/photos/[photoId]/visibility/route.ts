import { findPhotoOriginal, setPhotoVisibility } from "@team-photo/db";
import { NextResponse } from "next/server";
import { z } from "zod";

import { requireAdmin } from "@/server/auth/require-admin";
import { isStrictUuid } from "@/server/uuid";

type RouteContext = { params: Promise<{ photoId: string }> };
const visibilitySchema = z.object({ visible: z.boolean() });

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  await requireAdmin();
  const { photoId } = await context.params;
  if (!isStrictUuid(photoId)) return NextResponse.json({ error: "照片当前无法更新显示状态" }, { status: 404 });
  const input = await readVisibility(request);
  if (!input) return NextResponse.json({ error: "显示设置无效" }, { status: 400 });
  const photo = await findPhotoOriginal(photoId);
  if (!photo || !(await setPhotoVisibility(photoId, input.visible))) {
    return NextResponse.json({ error: "照片当前无法更新显示状态" }, { status: 404 });
  }
  if (isFormRequest(request)) {
    return NextResponse.redirect(new URL(`/admin/events/${photo.eventId}/photos`, request.url), 303);
  }
  return NextResponse.json({ ok: true });
}

async function readVisibility(request: Request): Promise<{ visible: boolean } | null> {
  if (isFormRequest(request)) {
    const form = await request.formData();
    return visibilitySchema.safeParse({ visible: form.get("visible") === "true" }).data ?? null;
  }
  try {
    const parsed = visibilitySchema.safeParse(await request.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function isFormRequest(request: Request): boolean {
  return request.headers.get("content-type")?.includes("application/x-www-form-urlencoded") ?? false;
}
