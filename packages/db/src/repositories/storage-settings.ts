import type { Pool, PoolClient } from "pg";

import { getPool, withTransaction } from "../client";

type Queryable = Pool | PoolClient;

export type StorageSecretEnvelope = {
  nonce: string;
  ciphertext: string;
  authTag: string;
};

export type StorageSettingsRecord = {
  id: string;
  region: string;
  endpoint: string;
  bucket: string;
  publicDomain: string | null;
  accessKeyId: string;
  secretEnvelope: StorageSecretEnvelope;
  maxFileBytes: number;
  createdAt: Date;
  updatedAt: Date;
};

export type SaveStorageSettingsInput = Omit<
  StorageSettingsRecord,
  "createdAt" | "updatedAt"
>;

type StorageSettingsRow = {
  id: string;
  region: string;
  endpoint: string;
  bucket: string;
  public_domain: string | null;
  access_key_id: string;
  secret_nonce: Buffer;
  secret_ciphertext: Buffer;
  secret_auth_tag: Buffer;
  max_file_bytes: string;
  created_at: Date;
  updated_at: Date;
};

const returningColumns = `
  id, region, endpoint, bucket, public_domain, access_key_id, secret_nonce,
  secret_ciphertext, secret_auth_tag, max_file_bytes, created_at, updated_at
`;

export async function getStorageSettings(
  client?: Queryable,
): Promise<StorageSettingsRecord | null> {
  const result = await database(client).query<StorageSettingsRow>(
    `SELECT ${returningColumns} FROM storage_settings WHERE singleton = true`,
  );
  return result.rows[0] ? toStorageSettings(result.rows[0]) : null;
}

export async function lockStorageSettingsForSave(client: PoolClient): Promise<{
  current: StorageSettingsRecord | null;
  hasObjectState: boolean;
}> {
  await client.query("SELECT pg_advisory_xact_lock(741025031904::bigint)");
  const [current, state] = await Promise.all([
    getStorageSettings(client),
    client.query<{ has_object_state: boolean }>(
      `SELECT (
        EXISTS (SELECT 1 FROM photos)
        OR EXISTS (SELECT 1 FROM media_jobs)
        OR EXISTS (SELECT 1 FROM rejected_upload_cleanups)
        OR EXISTS (
          SELECT 1 FROM storage_settings WHERE location_frozen_at IS NOT NULL
        )
        OR EXISTS (
          SELECT 1 FROM events
          WHERE desktop_cover_key <> '' OR mobile_cover_key <> '' OR logo_key <> ''
        )
      ) AS has_object_state`,
    ),
  ]);
  return {
    current,
    hasObjectState: state.rows[0]?.has_object_state ?? false,
  };
}

export type UploadSigningContext = {
  event: { id: string; acceptingUploads: boolean } | null;
  settings: StorageSettingsRecord | null;
};

export async function getUploadSigningContext(eventId: string): Promise<UploadSigningContext> {
  return withTransaction((client) => lockUploadSigningContext(eventId, client));
}

export async function lockUploadSigningContext(
  eventId: string,
  client: PoolClient,
): Promise<UploadSigningContext> {
  await client.query("SELECT pg_advisory_xact_lock(741025031904::bigint)");
  const eventResult = await client.query<{ id: string; accepting_uploads: boolean }>(
    `SELECT id, accepting_uploads FROM events WHERE id = $1`,
    [eventId],
  );
  const eventRow = eventResult.rows[0];
  if (!eventRow) return { event: null, settings: null };
  const event = { id: eventRow.id, acceptingUploads: eventRow.accepting_uploads };
  if (!event.acceptingUploads) return { event, settings: null };

  const settingsResult = await client.query<StorageSettingsRow>(
    `UPDATE storage_settings SET
       location_frozen_at = COALESCE(location_frozen_at, CURRENT_TIMESTAMP)
     WHERE singleton = true
     RETURNING ${returningColumns}`,
  );
  const settingsRow = settingsResult.rows[0];
  return { event, settings: settingsRow ? toStorageSettings(settingsRow) : null };
}

export async function saveStorageSettings(
  input: SaveStorageSettingsInput,
  client?: Queryable,
): Promise<StorageSettingsRecord> {
  const result = await database(client).query<StorageSettingsRow>(
    `INSERT INTO storage_settings (
      id, region, endpoint, bucket, public_domain, access_key_id, secret_nonce,
      secret_ciphertext, secret_auth_tag, max_file_bytes
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    ON CONFLICT (singleton) DO UPDATE SET
      region = EXCLUDED.region,
      endpoint = EXCLUDED.endpoint,
      bucket = EXCLUDED.bucket,
      public_domain = EXCLUDED.public_domain,
      access_key_id = EXCLUDED.access_key_id,
      secret_nonce = EXCLUDED.secret_nonce,
      secret_ciphertext = EXCLUDED.secret_ciphertext,
      secret_auth_tag = EXCLUDED.secret_auth_tag,
      max_file_bytes = EXCLUDED.max_file_bytes,
      updated_at = CURRENT_TIMESTAMP
    RETURNING ${returningColumns}`,
    [
      input.id,
      input.region,
      input.endpoint,
      input.bucket,
      input.publicDomain,
      input.accessKeyId,
      Buffer.from(input.secretEnvelope.nonce, "base64"),
      Buffer.from(input.secretEnvelope.ciphertext, "base64"),
      Buffer.from(input.secretEnvelope.authTag, "base64"),
      input.maxFileBytes,
    ],
  );
  const row = result.rows[0];
  if (!row) throw new Error("Storage settings save did not return a record");
  return toStorageSettings(row);
}

function database(client?: Queryable): Queryable {
  return client ?? getPool();
}

function toStorageSettings(row: StorageSettingsRow): StorageSettingsRecord {
  return {
    id: row.id,
    region: row.region,
    endpoint: row.endpoint,
    bucket: row.bucket,
    publicDomain: row.public_domain,
    accessKeyId: row.access_key_id,
    secretEnvelope: {
      nonce: row.secret_nonce.toString("base64"),
      ciphertext: row.secret_ciphertext.toString("base64"),
      authTag: row.secret_auth_tag.toString("base64"),
    },
    maxFileBytes: Number(row.max_file_bytes),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
