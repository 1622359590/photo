import type { Pool, PoolClient } from "pg";

import { getPool } from "../client";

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
