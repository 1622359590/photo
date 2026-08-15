import { createHash, randomBytes } from "node:crypto";

export const adminSessionCookieName = "team_photo_admin_session";
const sessionLifetimeMilliseconds = 7 * 24 * 60 * 60 * 1_000;

export type SessionPrincipal = { id: string; username: string };

export type StoredSessionPrincipal = SessionPrincipal & { expiresAt: Date };

export function hashSessionBearer(bearer: string): string {
  return createHash("sha256").update(bearer).digest("hex");
}

export function sessionCookieOptions(expiresAt: Date) {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "lax" as const,
    path: "/",
    expires: expiresAt,
  };
}

export async function createSession(input: {
  adminId: string;
  now?: Date;
  persist: (session: {
    adminId: string;
    bearerHash: string;
    expiresAt: Date;
  }) => Promise<void>;
}): Promise<{ bearer: string; expiresAt: Date }> {
  const now = input.now ?? new Date();
  const bearer = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + sessionLifetimeMilliseconds);
  await input.persist({
    adminId: input.adminId,
    bearerHash: hashSessionBearer(bearer),
    expiresAt,
  });
  return { bearer, expiresAt };
}

export async function getSessionPrincipal(input: {
  bearer: string | undefined;
  now?: Date;
  findByBearerHash: (bearerHash: string) => Promise<StoredSessionPrincipal | null>;
}): Promise<SessionPrincipal | null> {
  if (!input.bearer) return null;
  const session = await input.findByBearerHash(hashSessionBearer(input.bearer));
  if (!session || session.expiresAt.getTime() <= (input.now ?? new Date()).getTime()) {
    return null;
  }
  return { id: session.id, username: session.username };
}
