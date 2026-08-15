import { describe, expect, it, vi } from "vitest";

import { createInitialAdministrator } from "../../apps/web/src/server/auth/create-initial-admin";

describe("one-time administrator creation", () => {
  it("hashes the password and creates the first administrator without returning the password", async () => {
    const createAdmin = vi.fn().mockResolvedValue({ id: "admin-1", username: "owner", passwordHash: "hash" });
    const result = await createInitialAdministrator({
      username: "owner",
      password: "correct horse battery staple",
      countAdmins: async () => 0,
      hashPassword: async () => "argon2id-hash",
      createAdmin,
    });

    expect(createAdmin).toHaveBeenCalledWith({ username: "owner", passwordHash: "argon2id-hash" });
    expect(result).toEqual({ id: "admin-1", username: "owner" });
    expect(JSON.stringify(result)).not.toContain("correct horse battery staple");
  });

  it("refuses to run after any administrator exists", async () => {
    const createAdmin = vi.fn();
    await expect(createInitialAdministrator({
      username: "second-owner",
      password: "correct horse battery staple",
      countAdmins: async () => 1,
      hashPassword: async () => "unused",
      createAdmin,
    })).rejects.toThrow("already exists");
    expect(createAdmin).not.toHaveBeenCalled();
  });

  it("rejects usernames that the database constraint cannot store", async () => {
    await expect(createInitialAdministrator({
      username: "a".repeat(65),
      password: "correct horse battery staple",
      countAdmins: async () => 0,
      hashPassword: async () => "unused",
      createAdmin: vi.fn(),
    })).rejects.toThrow("3-64");
  });
});
