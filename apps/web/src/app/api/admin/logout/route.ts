import { deleteAdminSession } from "@team-photo/db";
import { NextResponse } from "next/server";

import { adminSessionCookieName, hashSessionBearer } from "@/server/auth/session";

export async function POST(request: Request): Promise<Response> {
  const bearer = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${adminSessionCookieName}=`))
    ?.slice(adminSessionCookieName.length + 1);
  if (bearer) await deleteAdminSession(hashSessionBearer(bearer));

  const response = NextResponse.redirect(new URL("/admin/login", request.url), 303);
  response.cookies.set(adminSessionCookieName, "", {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    expires: new Date(0),
  });
  return response;
}
