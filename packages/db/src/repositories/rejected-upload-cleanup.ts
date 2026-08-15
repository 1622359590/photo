import type { Pool, PoolClient } from "pg";

import { getPool } from "../client";

type Queryable = Pool | PoolClient;

export type RejectedUploadCleanupRecord = {
  id: string;
  objectKey: string;
  storageSettingsId: string;
  status: "queued" | "processing" | "completed";
  attempts: number;
  availableAt: Date;
  leaseOwner: string | null;
  leaseExpiresAt: Date | null;
  lastError: string;
  createdAt: Date;
  updatedAt: Date;
};

export async function enqueueRejectedUploadCleanup(
  input: { objectKey: string; storageSettingsId: string; safeError: string },
  client?: Queryable,
): Promise<RejectedUploadCleanupRecord> {
  const result = await database(client).query<CleanupRow>(
    `INSERT INTO rejected_upload_cleanups (
      object_key, storage_settings_id, attempts, available_at, last_error
    ) VALUES ($1, $2, 1, CURRENT_TIMESTAMP, $3)
    ON CONFLICT (object_key) DO UPDATE SET
      storage_settings_id = EXCLUDED.storage_settings_id,
      status = 'queued',
      attempts = rejected_upload_cleanups.attempts + 1,
      available_at = CURRENT_TIMESTAMP,
      lease_owner = NULL,
      lease_expires_at = NULL,
      last_error = EXCLUDED.last_error,
      updated_at = CURRENT_TIMESTAMP
    RETURNING ${returningColumns}`,
    [input.objectKey, input.storageSettingsId, input.safeError],
  );
  const row = result.rows[0];
  if (!row) throw new Error("Rejected upload cleanup insert did not return a record");
  return toCleanup(row);
}

export async function leaseNextRejectedUploadCleanup(
  input: { leaseOwner: string; leaseExpiresAt: Date },
  client?: Queryable,
): Promise<RejectedUploadCleanupRecord | null> {
  const result = await database(client).query<CleanupRow>(
    `WITH candidate AS (
      SELECT cleanup.id FROM rejected_upload_cleanups cleanup
      WHERE (cleanup.status = 'queued' AND cleanup.available_at <= CURRENT_TIMESTAMP)
         OR (cleanup.status = 'processing' AND cleanup.lease_expires_at <= CURRENT_TIMESTAMP)
      ORDER BY available_at, created_at
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    UPDATE rejected_upload_cleanups cleanup
    SET status = 'processing', lease_owner = $1, lease_expires_at = $2, updated_at = CURRENT_TIMESTAMP
    FROM candidate
    WHERE cleanup.id = candidate.id
    RETURNING cleanup.id, cleanup.object_key, cleanup.storage_settings_id, cleanup.status, cleanup.attempts,
      cleanup.available_at, cleanup.lease_owner, cleanup.lease_expires_at, cleanup.last_error,
      cleanup.created_at, cleanup.updated_at`,
    [input.leaseOwner, input.leaseExpiresAt],
  );
  return result.rows[0] ? toCleanup(result.rows[0]) : null;
}

export async function rescheduleRejectedUploadCleanup(
  input: { id: string; leaseOwner: string; availableAt: Date; safeError: string },
  client?: Queryable,
): Promise<boolean> {
  const result = await database(client).query(
    `UPDATE rejected_upload_cleanups
     SET status = 'queued', attempts = attempts + 1, available_at = $3,
         lease_owner = NULL, lease_expires_at = NULL, last_error = $4, updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND status = 'processing' AND lease_owner = $2`,
    [input.id, input.leaseOwner, input.availableAt, input.safeError],
  );
  return result.rowCount === 1;
}

export async function completeRejectedUploadCleanup(
  input: { id: string; leaseOwner: string },
  client?: Queryable,
): Promise<boolean> {
  const result = await database(client).query(
    `UPDATE rejected_upload_cleanups
     SET status = 'completed', lease_owner = NULL, lease_expires_at = NULL, updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND status = 'processing' AND lease_owner = $2`,
    [input.id, input.leaseOwner],
  );
  return result.rowCount === 1;
}

type CleanupRow = {
  id: string;
  object_key: string;
  storage_settings_id: string;
  status: RejectedUploadCleanupRecord["status"];
  attempts: number;
  available_at: Date;
  lease_owner: string | null;
  lease_expires_at: Date | null;
  last_error: string;
  created_at: Date;
  updated_at: Date;
};

const returningColumns = `
  id, object_key, storage_settings_id, status, attempts, available_at,
  lease_owner, lease_expires_at, last_error, created_at, updated_at
`;

function database(client?: Queryable): Queryable {
  return client ?? getPool();
}

function toCleanup(row: CleanupRow): RejectedUploadCleanupRecord {
  return {
    id: row.id,
    objectKey: row.object_key,
    storageSettingsId: row.storage_settings_id,
    status: row.status,
    attempts: row.attempts,
    availableAt: row.available_at,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
