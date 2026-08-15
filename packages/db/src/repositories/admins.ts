import type { Pool, PoolClient } from "pg";

import { getPool } from "../client";

type Queryable = Pool | PoolClient;

export type AdminRecord = {
  id: string;
  username: string;
  passwordHash: string;
};

export type AdminSessionPrincipal = {
  id: string;
  username: string;
  expiresAt: Date;
};

function database(client?: Queryable): Queryable {
  return client ?? getPool();
}

export async function createAdmin(
  input: { username: string; passwordHash: string },
  client?: Queryable,
): Promise<AdminRecord> {
  const result = await database(client).query<{
    id: string;
    username: string;
    password_hash: string;
  }>(
    `INSERT INTO admins (username, password_hash)
     VALUES ($1, $2)
     RETURNING id, username, password_hash`,
    [input.username, input.passwordHash],
  );
  const row = result.rows[0];
  if (!row) throw new Error("Administrator insert did not return a record");
  return toAdmin(row);
}

export async function countAdmins(client?: Queryable): Promise<number> {
  const result = await database(client).query<{ count: string }>(
    "SELECT count(*)::text AS count FROM admins",
  );
  return Number(result.rows[0]?.count ?? 0);
}

export async function findAdminByUsername(
  username: string,
  client?: Queryable,
): Promise<AdminRecord | null> {
  const result = await database(client).query<{
    id: string;
    username: string;
    password_hash: string;
  }>(
    "SELECT id, username, password_hash FROM admins WHERE username = $1",
    [username],
  );
  return result.rows[0] ? toAdmin(result.rows[0]) : null;
}

export async function createAdminSession(
  input: { adminId: string; bearerHash: string; expiresAt: Date },
  client?: Queryable,
): Promise<void> {
  await database(client).query(
    `INSERT INTO admin_sessions (admin_id, bearer_hash, expires_at)
     VALUES ($1, $2, $3)`,
    [input.adminId, input.bearerHash, input.expiresAt],
  );
}

export async function findAdminBySessionHash(
  bearerHash: string,
  client?: Queryable,
): Promise<AdminSessionPrincipal | null> {
  const result = await database(client).query<{
    id: string;
    username: string;
    expires_at: Date;
  }>(
    `SELECT admins.id, admins.username, admin_sessions.expires_at
     FROM admin_sessions
     INNER JOIN admins ON admins.id = admin_sessions.admin_id
     WHERE admin_sessions.bearer_hash = $1`,
    [bearerHash],
  );
  const row = result.rows[0];
  return row
    ? { id: row.id, username: row.username, expiresAt: row.expires_at }
    : null;
}

export async function deleteAdminSession(
  bearerHash: string,
  client?: Queryable,
): Promise<void> {
  await database(client).query("DELETE FROM admin_sessions WHERE bearer_hash = $1", [
    bearerHash,
  ]);
}

function toAdmin(row: { id: string; username: string; password_hash: string }): AdminRecord {
  return { id: row.id, username: row.username, passwordHash: row.password_hash };
}
