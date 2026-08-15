export async function createInitialAdministrator(dependencies: {
  username: string;
  password: string;
  countAdmins(): Promise<number>;
  hashPassword(password: string): Promise<string>;
  createAdmin(input: { username: string; passwordHash: string }): Promise<{
    id: string;
    username: string;
  }>;
}): Promise<{ id: string; username: string }> {
  const username = dependencies.username.trim();
  if (!/^[A-Za-z0-9._-]{3,64}$/.test(username)) {
    throw new Error("ADMIN_USERNAME must be 3-64 safe characters");
  }
  if (dependencies.password.length < 16) {
    throw new Error("ADMIN_PASSWORD must contain at least 16 characters");
  }
  if ((await dependencies.countAdmins()) !== 0) {
    throw new Error("An administrator already exists; admin:create is one-time only");
  }
  const created = await dependencies.createAdmin({
    username,
    passwordHash: await dependencies.hashPassword(dependencies.password),
  });
  return { id: created.id, username: created.username };
}
