import { createAdminSession, findAdminByUsername } from "@team-photo/db";
import { NextResponse } from "next/server";
import { z } from "zod";

import { verifyPassword } from "@/server/auth/password";
import {
  adminSessionCookieName,
  createSession,
  sessionCookieOptions,
} from "@/server/auth/session";

const loginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(1_024),
});

export async function POST(request: Request): Promise<Response> {
  const payload = await readPayload(request);
  const parsed = loginSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ fieldErrors: parsed.error.flatten().fieldErrors }, { status: 400 });
  }

  const admin = await findAdminByUsername(parsed.data.username);
  if (!admin || !(await verifyPassword(admin.passwordHash, parsed.data.password))) {
    return NextResponse.json({ error: "用户名或密码不正确" }, { status: 401 });
  }

  const session = await createSession({
    adminId: admin.id,
    persist: createAdminSession,
  });
  const response = isFormRequest(request)
    ? NextResponse.redirect(new URL("/admin/events", request.url), 303)
    : NextResponse.json({ ok: true });
  response.cookies.set(adminSessionCookieName, session.bearer, sessionCookieOptions(session.expiresAt));
  return response;
}

async function readPayload(request: Request): Promise<unknown> {
  if (isFormRequest(request)) return Object.fromEntries(await request.formData());
  return request.json();
}

function isFormRequest(request: Request): boolean {
  return request.headers.get("content-type")?.includes("application/x-www-form-urlencoded") ?? false;
}
