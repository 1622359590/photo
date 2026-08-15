import type { Pool, PoolClient } from "pg";

import { getPool, withTransaction } from "../client";

type Queryable = Pool | PoolClient;

export type EventInput = {
  slug: string;
  name: string;
  description: string;
  eventDate: string;
  location: string;
  desktopCoverKey: string;
  mobileCoverKey: string;
  logoKey: string;
  themeColor: string;
  acceptingUploads: boolean;
  publicDownloads: boolean;
};

export type EventRecord = EventInput & {
  id: string;
  createdAt: Date;
  updatedAt: Date;
};

type EventRow = {
  id: string;
  slug: string;
  name: string;
  description: string;
  event_date: string;
  location: string;
  desktop_cover_key: string;
  mobile_cover_key: string;
  logo_key: string;
  theme_color: string;
  accepting_uploads: boolean;
  public_downloads: boolean;
  created_at: Date;
  updated_at: Date;
};

function database(client?: Queryable): Queryable {
  return client ?? getPool();
}

const returningColumns = `
  id, slug, name, description, event_date::text AS event_date, location, desktop_cover_key,
  mobile_cover_key, logo_key, theme_color, accepting_uploads, public_downloads,
  created_at, updated_at
`;

export async function createEvent(
  input: EventInput,
  client?: Queryable,
): Promise<EventRecord> {
  const result = await database(client).query<EventRow>(
    `INSERT INTO events (
      slug, name, description, event_date, location, desktop_cover_key,
      mobile_cover_key, logo_key, theme_color, accepting_uploads, public_downloads
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    RETURNING ${returningColumns}`,
    values(input),
  );
  const row = result.rows[0];
  if (!row) throw new Error("Event insert did not return a record");
  return toEvent(row);
}

export async function updateEvent(
  id: string,
  input: EventInput,
  client?: Queryable,
): Promise<EventRecord | null> {
  const result = await database(client).query<EventRow>(
    `UPDATE events SET
      slug = $2, name = $3, description = $4, event_date = $5, location = $6,
      desktop_cover_key = $7, mobile_cover_key = $8, logo_key = $9,
      theme_color = $10, accepting_uploads = $11, public_downloads = $12,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = $1
    RETURNING ${returningColumns}`,
    [id, ...values(input)],
  );
  return result.rows[0] ? toEvent(result.rows[0]) : null;
}

export async function getEventBySlug(
  slug: string,
  client?: Queryable,
): Promise<EventRecord | null> {
  const result = await database(client).query<EventRow>(
    `SELECT ${returningColumns} FROM events WHERE slug = $1`,
    [slug],
  );
  return result.rows[0] ? toEvent(result.rows[0]) : null;
}

export async function getEventById(
  id: string,
  client?: Queryable,
): Promise<EventRecord | null> {
  const result = await database(client).query<EventRow>(
    `SELECT ${returningColumns} FROM events WHERE id = $1`,
    [id],
  );
  return result.rows[0] ? toEvent(result.rows[0]) : null;
}

export async function listEvents(client?: Queryable): Promise<EventRecord[]> {
  const result = await database(client).query<EventRow>(
    `SELECT ${returningColumns} FROM events ORDER BY event_date DESC, created_at DESC`,
  );
  return result.rows.map(toEvent);
}

export async function deleteEvent(id: string, client?: PoolClient): Promise<boolean> {
  if (client) return deleteEventInTransaction(id, client);
  return withTransaction((transaction) => deleteEventInTransaction(id, transaction));
}

async function deleteEventInTransaction(id: string, client: PoolClient): Promise<boolean> {
  const event = await client.query<{
    desktop_cover_key: string;
    mobile_cover_key: string;
    logo_key: string;
  }>(
    `SELECT desktop_cover_key, mobile_cover_key, logo_key
     FROM events WHERE id = $1 FOR UPDATE`,
    [id],
  );
  const eventRow = event.rows[0];
  if (!eventRow) return false;
  const state = await client.query<{ photo_count: string; settings_count: string }>(
    `SELECT
      (SELECT count(*)::text FROM photos WHERE event_id = $1) AS photo_count,
      (SELECT count(*)::text FROM storage_settings WHERE singleton = true) AS settings_count`,
    [id],
  );
  const counts = state.rows[0];
  const hasEventAssets = [
    eventRow.desktop_cover_key,
    eventRow.mobile_cover_key,
    eventRow.logo_key,
  ].some(Boolean);
  if ((Number(counts?.photo_count ?? 0) > 0 || hasEventAssets) && Number(counts?.settings_count ?? 0) !== 1) {
    throw new Error("活动对象缺少对应存储配置，无法安全删除活动");
  }
  await client.query(
    `INSERT INTO rejected_upload_cleanups (object_key, storage_settings_id, last_error)
     SELECT object_key, settings.id, 'event deleted; private object pending cleanup'
     FROM photos p
     CROSS JOIN storage_settings settings
     CROSS JOIN LATERAL unnest(ARRAY[p.original_key, p.thumbnail_key, p.display_key]) AS object_key
     WHERE p.event_id = $1 AND object_key IS NOT NULL
     ON CONFLICT (object_key) DO NOTHING`,
    [id],
  );
  await client.query(
    `INSERT INTO rejected_upload_cleanups (object_key, storage_settings_id, last_error)
     SELECT object_key, settings.id, 'event deleted; private object pending cleanup'
     FROM events e
     CROSS JOIN storage_settings settings
     CROSS JOIN LATERAL unnest(
       ARRAY[e.desktop_cover_key, e.mobile_cover_key, e.logo_key]
     ) AS object_key
     WHERE e.id = $1 AND object_key <> ''
       AND NOT EXISTS (
         SELECT 1 FROM events other
         WHERE other.id <> e.id
           AND object_key = ANY(
             ARRAY[other.desktop_cover_key, other.mobile_cover_key, other.logo_key]
           )
       )
     ON CONFLICT (object_key) DO NOTHING`,
    [id],
  );
  const deleted = await client.query("DELETE FROM events WHERE id = $1", [id]);
  return deleted.rowCount === 1;
}

function values(input: EventInput): [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  boolean,
  boolean,
] {
  return [
    input.slug,
    input.name,
    input.description,
    input.eventDate,
    input.location,
    input.desktopCoverKey,
    input.mobileCoverKey,
    input.logoKey,
    input.themeColor,
    input.acceptingUploads,
    input.publicDownloads,
  ];
}

function toEvent(row: EventRow): EventRecord {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    eventDate: row.event_date,
    location: row.location,
    desktopCoverKey: row.desktop_cover_key,
    mobileCoverKey: row.mobile_cover_key,
    logoKey: row.logo_key,
    themeColor: row.theme_color,
    acceptingUploads: row.accepting_uploads,
    publicDownloads: row.public_downloads,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
