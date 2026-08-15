import { countAdmins, createAdmin, withTransaction } from "@team-photo/db/node";

import { createInitialAdministrator } from "../server/auth/create-initial-admin";
import { hashPassword } from "../server/auth/password";

async function main(): Promise<void> {
  const username = required("ADMIN_USERNAME");
  const password = required("ADMIN_PASSWORD");
  const created = await withTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(741025031905::bigint)");
    return createInitialAdministrator({
      username,
      password,
      countAdmins: () => countAdmins(client),
      hashPassword,
      createAdmin: (input) => createAdmin(input, client),
    });
  });
  process.stdout.write(`Administrator created: ${created.username}\n`);
}

function required(name: "ADMIN_USERNAME" | "ADMIN_PASSWORD"): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Administrator creation failed");
  process.exitCode = 1;
});
