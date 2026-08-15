import { findAdminBySessionHash } from "@team-photo/db";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import {
  adminSessionCookieName,
  getSessionPrincipal,
  type SessionPrincipal,
} from "./session";

export async function requireAdmin(): Promise<SessionPrincipal> {
  const cookieStore = await cookies();
  const principal = await getSessionPrincipal({
    bearer: cookieStore.get(adminSessionCookieName)?.value,
    findByBearerHash: findAdminBySessionHash,
  });
  if (!principal) redirect("/admin/login");
  return principal;
}
