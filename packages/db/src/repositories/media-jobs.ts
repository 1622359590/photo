import type { Pool, PoolClient } from "pg";

import { getPool, withTransaction } from "../client";

type Queryable = Pool | PoolClient;

export type MediaJobRecord = {
  id: string;
  photoId: string;
  eventId: string;
  originalKey: string;
  originalContentType: string;
  status: "queued" | "processing" | "completed" | "failed";
  attempts: number;
  availableAt: Date;
  leaseOwner: string | null;
  leaseExpiresAt: Date | null;
  lastError: string | null;
};

export type CompletedMedia = {
  thumbnailKey: string;
  displayKey: string;
  width: number;
  height: number;
};

export type AdminPhotoRecord = {
  id: string;
  eventId: string;
  originalName: string;
  status: "uploaded" | "processing" | "published" | "failed" | "hidden";
  safeError: string | null;
  createdAt: Date;
};

type MediaJobRow = {
  id: string;
  photo_id: string;
  event_id: string;
  original_key: string;
  original_content_type: string;
  status: MediaJobRecord["status"];
  attempts: number;
  available_at: Date;
  lease_owner: string | null;
  lease_expires_at: Date | null;
  last_error: string | null;
};

const jobColumns = `
  j.id, j.photo_id, p.event_id, p.original_key, p.original_content_type,
  j.status, j.attempts, j.available_at, j.lease_owner, j.lease_expires_at, j.last_error
`;

export async function leaseNextJob(
  workerId: string,
  leaseSeconds: number,
  client?: Queryable,
): Promise<MediaJobRecord | null> {
  const result = await database(client).query<MediaJobRow>(
    `WITH candidate AS (
      SELECT id, photo_id
      FROM media_jobs
      WHERE (status = 'queued' AND available_at <= CURRENT_TIMESTAMP)
         OR (status = 'processing' AND lease_expires_at <= CURRENT_TIMESTAMP)
      ORDER BY available_at, created_at
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    ), leased AS (
      UPDATE media_jobs j
      SET status = 'processing', attempts = j.attempts + 1,
          lease_owner = $1,
          lease_expires_at = CURRENT_TIMESTAMP + ($2 * INTERVAL '1 second'),
          updated_at = CURRENT_TIMESTAMP
      FROM candidate
      WHERE j.id = candidate.id
      RETURNING j.*
    )
    UPDATE photos p
    SET status = CASE WHEN p.status = 'hidden' THEN 'hidden'::photo_status ELSE 'processing'::photo_status END,
        updated_at = CURRENT_TIMESTAMP
    FROM leased j
    WHERE p.id = j.photo_id
    RETURNING ${jobColumns}`,
    [workerId, leaseSeconds],
  );
  return result.rows[0] ? toMediaJob(result.rows[0]) : null;
}

export async function completeJob(
  jobId: string,
  leaseOwner: string,
  result: CompletedMedia,
  client?: PoolClient,
): Promise<boolean> {
  if (client) return complete(client, jobId, leaseOwner, result);
  return withTransaction((transaction) => complete(transaction, jobId, leaseOwner, result));
}

async function complete(
  client: PoolClient,
  jobId: string,
  leaseOwner: string,
  result: CompletedMedia,
): Promise<boolean> {
  const completed = await client.query(
    `WITH finished AS (
      UPDATE media_jobs
      SET status = 'completed', lease_owner = NULL, lease_expires_at = NULL,
          last_error = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND status = 'processing' AND lease_owner = $2 AND lease_expires_at > CURRENT_TIMESTAMP
      RETURNING photo_id
    )
    UPDATE photos p
    SET thumbnail_key = $3, display_key = $4, width = $5, height = $6,
        status = CASE WHEN p.status = 'hidden' THEN 'hidden'::photo_status ELSE 'published'::photo_status END,
        safe_error = NULL, published_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
    FROM finished
    WHERE p.id = finished.photo_id`,
    [jobId, leaseOwner, result.thumbnailKey, result.displayKey, result.width, result.height],
  );
  return completed.rowCount === 1;
}

export async function failJob(
  jobId: string,
  leaseOwner: string,
  safeMessage: string,
  client?: PoolClient,
): Promise<boolean> {
  if (client) return fail(client, jobId, leaseOwner, safeMessage);
  return withTransaction((transaction) => fail(transaction, jobId, leaseOwner, safeMessage));
}

async function fail(client: PoolClient, jobId: string, leaseOwner: string, safeMessage: string): Promise<boolean> {
  const failed = await client.query(
    `WITH changed AS (
      UPDATE media_jobs
      SET status = CASE WHEN attempts >= 3 THEN 'failed'::media_job_status ELSE 'queued'::media_job_status END,
          available_at = CASE
            WHEN attempts >= 3 THEN available_at
            ELSE CURRENT_TIMESTAMP + (LEAST(300, POWER(2, attempts)::integer) * INTERVAL '1 second')
          END,
          lease_owner = NULL, lease_expires_at = NULL, last_error = $3, updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND status = 'processing' AND lease_owner = $2 AND lease_expires_at > CURRENT_TIMESTAMP
      RETURNING photo_id, attempts
    )
    UPDATE photos p
    SET status = CASE WHEN changed.attempts >= 3 THEN 'failed'::photo_status ELSE 'uploaded'::photo_status END,
        safe_error = $3, updated_at = CURRENT_TIMESTAMP
    FROM changed
    WHERE p.id = changed.photo_id`,
    [jobId, leaseOwner, safeMessage],
  );
  return failed.rowCount === 1;
}

export async function retryPhotoJob(photoId: string, client?: PoolClient): Promise<boolean> {
  if (client) return retry(client, photoId);
  return withTransaction((transaction) => retry(transaction, photoId));
}

async function retry(client: PoolClient, photoId: string): Promise<boolean> {
  const retried = await client.query(
    `WITH queued AS (
      UPDATE media_jobs
      SET status = 'queued', attempts = 0, available_at = CURRENT_TIMESTAMP,
          lease_owner = NULL, lease_expires_at = NULL, last_error = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE photo_id = $1 AND status = 'failed'
      RETURNING photo_id
    )
    UPDATE photos p
    SET status = 'uploaded', safe_error = NULL, updated_at = CURRENT_TIMESTAMP
    FROM queued
    WHERE p.id = queued.photo_id`,
    [photoId],
  );
  return retried.rowCount === 1;
}

export async function listEventPhotos(eventId: string, client?: Queryable): Promise<AdminPhotoRecord[]> {
  const result = await database(client).query<{
    id: string;
    event_id: string;
    original_name: string;
    status: AdminPhotoRecord["status"];
    safe_error: string | null;
    created_at: Date;
  }>(
    `SELECT id, event_id, original_name, status, safe_error, created_at
     FROM photos WHERE event_id = $1 ORDER BY created_at DESC, id DESC`,
    [eventId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    eventId: row.event_id,
    originalName: row.original_name,
    status: row.status,
    safeError: row.safe_error,
    createdAt: row.created_at,
  }));
}

export async function setPhotoVisibility(
  photoId: string,
  visible: boolean,
  client?: Queryable,
): Promise<boolean> {
  const result = await database(client).query(
    `UPDATE photos
     SET status = CASE
       WHEN $2 AND status = 'hidden' THEN 'published'::photo_status
       WHEN NOT $2 AND status = 'published' THEN 'hidden'::photo_status
       ELSE status
     END,
     published_at = CASE
       WHEN $2 AND status = 'hidden' THEN CURRENT_TIMESTAMP
       ELSE published_at
     END,
     updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND status IN ('published', 'hidden')`,
    [photoId, visible],
  );
  return result.rowCount === 1;
}

export async function findPhotoOriginal(photoId: string, client?: Queryable): Promise<{
  eventId: string;
  originalKey: string;
  originalName: string;
} | null> {
  const result = await database(client).query<{ event_id: string; original_key: string; original_name: string }>(
    "SELECT event_id, original_key, original_name FROM photos WHERE id = $1",
    [photoId],
  );
  const row = result.rows[0];
  return row ? { eventId: row.event_id, originalKey: row.original_key, originalName: row.original_name } : null;
}

function database(client?: Queryable): Queryable {
  return client ?? getPool();
}

function toMediaJob(row: MediaJobRow): MediaJobRecord {
  return {
    id: row.id,
    photoId: row.photo_id,
    eventId: row.event_id,
    originalKey: row.original_key,
    originalContentType: row.original_content_type,
    status: row.status,
    attempts: row.attempts,
    availableAt: row.available_at,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    lastError: row.last_error,
  };
}
