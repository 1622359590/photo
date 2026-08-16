import type { PoolClient } from "pg";

import { withTransaction } from "../client";

export type PhotoRecord = {
  id: string;
  eventId: string;
  originalKey: string;
  originalName: string;
  originalContentType: string;
  originalSizeBytes: number;
  status: "uploaded" | "processing" | "published" | "failed" | "hidden";
  createdAt: Date;
  updatedAt: Date;
};

export type CreatePhotoAfterUploadInput = Pick<
  PhotoRecord,
  "eventId" | "originalKey" | "originalName" | "originalContentType" | "originalSizeBytes"
> & { eventSlug: string };

type PhotoRow = {
  id: string;
  event_id: string;
  original_key: string;
  original_name: string;
  original_content_type: string;
  original_size_bytes: string;
  status: PhotoRecord["status"];
  created_at: Date;
  updated_at: Date;
};

const returningColumns = `
  id, event_id, original_key, original_name, original_content_type, original_size_bytes,
  status, created_at, updated_at
`;

export async function createPhotoAfterUpload(
  input: CreatePhotoAfterUploadInput,
  client?: PoolClient,
): Promise<PhotoRecord | null> {
  if (client) return create(client, input);
  return withTransaction((transaction) => create(transaction, input));
}

async function create(client: PoolClient, input: CreatePhotoAfterUploadInput): Promise<PhotoRecord | null> {
  const event = await client.query<{ id: string }>(
    `SELECT id FROM events
     WHERE id = $1 AND slug = $2
     FOR UPDATE`,
    [input.eventId, input.eventSlug],
  );
  if (!event.rows[0]) return null;
  const inserted = await client.query<PhotoRow>(
    `INSERT INTO photos (
      event_id, original_key, original_name, original_content_type, original_size_bytes
    ) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (original_key) DO NOTHING
    RETURNING ${returningColumns}`,
    [
      input.eventId,
      input.originalKey,
      input.originalName,
      input.originalContentType,
      input.originalSizeBytes,
    ],
  );
  const created = inserted.rows[0];
  if (created) {
    await client.query("INSERT INTO media_jobs (photo_id) VALUES ($1)", [created.id]);
    return toPhoto(created);
  }

  const existing = await client.query<PhotoRow>(
    `SELECT ${returningColumns} FROM photos WHERE original_key = $1`,
    [input.originalKey],
  );
  const row = existing.rows[0];
  if (!row) throw new Error("Existing photo was not found");
  return toPhoto(row);
}

function toPhoto(row: PhotoRow): PhotoRecord {
  return {
    id: row.id,
    eventId: row.event_id,
    originalKey: row.original_key,
    originalName: row.original_name,
    originalContentType: row.original_content_type,
    originalSizeBytes: Number(row.original_size_bytes),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
