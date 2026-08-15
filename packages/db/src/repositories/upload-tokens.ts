import type { Pool, PoolClient } from "pg";

import { getPool } from "../client";

type Queryable = Pool | PoolClient;

export async function saveUploadTokenHash(
  eventId: string,
  tokenHash: string,
  client?: Queryable,
): Promise<void> {
  await database(client).query(
    `INSERT INTO upload_tokens (event_id, token_hash, rotated_at)
     VALUES ($1, $2, CURRENT_TIMESTAMP)
     ON CONFLICT (event_id) DO UPDATE SET
       token_hash = EXCLUDED.token_hash,
       rotated_at = CURRENT_TIMESTAMP`,
    [eventId, tokenHash],
  );
}

export async function findUploadTokenHash(
  eventId: string,
  client?: Queryable,
): Promise<{ eventId: string; tokenHash: string } | null> {
  const result = await database(client).query<{ event_id: string; token_hash: string }>(
    "SELECT event_id, token_hash FROM upload_tokens WHERE event_id = $1",
    [eventId],
  );
  const row = result.rows[0];
  return row ? { eventId: row.event_id, tokenHash: row.token_hash } : null;
}

function database(client?: Queryable): Queryable {
  return client ?? getPool();
}
