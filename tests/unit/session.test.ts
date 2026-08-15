import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  createSession,
  getSessionPrincipal,
  sessionCookieOptions,
} from "../../apps/web/src/server/auth/session";

describe("administrator sessions", () => {
  it("stores only a SHA-256 digest and returns the raw bearer once", async () => {
    const persist = vi.fn().mockResolvedValue(undefined);
    const now = new Date("2026-08-15T00:00:00.000Z");

    const session = await createSession({ adminId: "admin-1", now, persist });

    expect(session.bearer).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(persist).toHaveBeenCalledWith({
      adminId: "admin-1",
      bearerHash: createHash("sha256").update(session.bearer).digest("hex"),
      expiresAt: new Date("2026-08-22T00:00:00.000Z"),
    });
    expect(JSON.stringify(persist.mock.calls)).not.toContain(session.bearer);
  });

  it("rejects expired session bearers", async () => {
    const principal = await getSessionPrincipal({
      bearer: "not-a-real-bearer",
      now: new Date("2026-08-15T00:00:00.000Z"),
      findByBearerHash: vi.fn().mockResolvedValue({
        id: "admin-1",
        username: "admin",
        expiresAt: new Date("2026-08-14T23:59:59.999Z"),
      }),
    });

    expect(principal).toBeNull();
  });

  it("sets the administrator cookie with browser-safe attributes", () => {
    expect(sessionCookieOptions(new Date("2026-08-22T00:00:00.000Z"))).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      expires: new Date("2026-08-22T00:00:00.000Z"),
    });
  });
});
