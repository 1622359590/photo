import { findUploadTokenHash, getEventBySlug } from "@team-photo/db";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";

import {
  createUploadSession,
  uploadSessionCookieName,
  uploadSessionCookieOptions,
  uploadSessionKeyFromBase64,
  verifyUploadToken,
} from "@/server/uploads/token";

const bootstrapSchema = z.object({
  eventSlug: z.string().trim().regex(/^[a-z0-9-]{3,64}$/),
  token: z.string().min(1).max(1_024),
});

export async function POST(request: Request): Promise<Response> {
  const parsed = bootstrapSchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: "上传链接无效" }, { status: 400 });
  const event = await getEventBySlug(parsed.data.eventSlug);
  if (!event) return NextResponse.json({ error: "活动不存在" }, { status: 404 });
  const valid = await verifyUploadToken(event.id, parsed.data.token, {
    find: findUploadTokenHash,
    async rotate() {},
  });
  if (!valid) return NextResponse.json({ error: "上传链接已失效" }, { status: 403 });

  const session = createUploadSession({
    eventId: event.id,
    key: uploadSessionKeyFromBase64(requiredSessionKey()),
  });
  const response = NextResponse.json({ event: { slug: event.slug, acceptingUploads: event.acceptingUploads } });
  (await cookies()).set(
    uploadSessionCookieName(event.slug),
    session.value,
    uploadSessionCookieOptions(session.expiresAt),
  );
  return response;
}

function requiredSessionKey(): string {
  const value = process.env.UPLOAD_SESSION_KEY_B64;
  if (!value) throw new Error("UPLOAD_SESSION_KEY_B64 is required");
  return value;
}
