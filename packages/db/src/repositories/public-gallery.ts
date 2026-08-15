import type { Pool, PoolClient } from "pg";

import { getPool } from "../client";

type Queryable = Pool | PoolClient;

export type PublicGalleryPhoto = {
  id: string;
  width: number;
  height: number;
  publishedAt: Date;
};

export type PublishedPhotoPage = {
  photos: PublicGalleryPhoto[];
  nextCursor: string | null;
  highWaterCursor: string | null;
};

export type PublicPhotoAsset = {
  objectKey: string;
  originalName: string;
};

type PublicPhotoRow = {
  id: string;
  width: number;
  height: number;
  published_at: Date;
};

type AssetRow = {
  object_key: string;
  original_name: string;
};

const emptyHighWaterCursor = encodeCursor(
  new Date(0),
  "00000000-0000-1000-8000-000000000000",
);

export async function listPublishedPhotos(
  eventId: string,
  cursor: string | null,
  limit: number,
  client?: Queryable,
): Promise<PublishedPhotoPage> {
  const requestedLimit = Math.min(60, Math.max(1, Math.trunc(limit) || 60));
  const decoded = cursor ? decodeCursor(cursor) : null;
  const values: unknown[] = [eventId, requestedLimit + 1];
  const cursorClause = decoded
    ? `AND (published_at, id) < ($3::timestamptz, $4::uuid)`
    : "";
  if (decoded) values.push(decoded.publishedAt, decoded.id);
  const result = await database(client).query<PublicPhotoRow>(
    `SELECT id, width, height, published_at
     FROM photos
     WHERE event_id = $1 AND status = 'published'
       AND width > 0 AND height > 0
       AND thumbnail_key IS NOT NULL AND display_key IS NOT NULL
       AND published_at IS NOT NULL
       ${cursorClause}
     ORDER BY published_at DESC, id DESC
     LIMIT $2`,
    values,
  );
  const hasMore = result.rows.length > requestedLimit;
  const rows = hasMore ? result.rows.slice(0, requestedLimit) : result.rows;
  const last = rows.at(-1);
  return {
    photos: rows.map((row) => ({
      id: row.id,
      width: row.width,
      height: row.height,
      publishedAt: row.published_at,
    })),
    nextCursor: hasMore && last ? encodeCursor(last.published_at, last.id) : null,
    highWaterCursor: rows[0]
      ? encodeCursor(rows[0].published_at, rows[0].id)
      : emptyHighWaterCursor,
  };
}

export async function listPublishedPhotosAfter(
  eventId: string,
  highWaterCursor: string,
  cursor: string | null,
  limit: number,
  client?: Queryable,
): Promise<PublishedPhotoPage> {
  const requestedLimit = Math.min(60, Math.max(1, Math.trunc(limit) || 60));
  const after = decodeCursor(highWaterCursor);
  const before = cursor ? decodeCursor(cursor) : null;
  const values: unknown[] = [
    eventId,
    requestedLimit + 1,
    after.publishedAt,
    after.id,
  ];
  const beforeClause = before
    ? "AND (published_at, id) < ($5::timestamptz, $6::uuid)"
    : "";
  if (before) values.push(before.publishedAt, before.id);
  const result = await database(client).query<PublicPhotoRow>(
    `SELECT id, width, height, published_at
     FROM photos
     WHERE event_id = $1 AND status = 'published'
       AND width > 0 AND height > 0
       AND thumbnail_key IS NOT NULL AND display_key IS NOT NULL
       AND published_at IS NOT NULL
       AND (published_at, id) > ($3::timestamptz, $4::uuid)
       ${beforeClause}
     ORDER BY published_at DESC, id DESC
     LIMIT $2`,
    values,
  );
  const hasMore = result.rows.length > requestedLimit;
  const rows = hasMore ? result.rows.slice(0, requestedLimit) : result.rows;
  const last = rows.at(-1);
  return {
    photos: rows.map((row) => ({
      id: row.id,
      width: row.width,
      height: row.height,
      publishedAt: row.published_at,
    })),
    nextCursor: hasMore && last ? encodeCursor(last.published_at, last.id) : null,
    highWaterCursor: rows[0]
      ? encodeCursor(rows[0].published_at, rows[0].id)
      : highWaterCursor,
  };
}

export async function countPublishedPhotos(
  eventId: string,
  client?: Queryable,
): Promise<number> {
  const result = await database(client).query<{ count: string }>(
    `SELECT count(*)::text AS count
     FROM photos
     WHERE event_id = $1 AND status = 'published'
       AND width > 0 AND height > 0
       AND thumbnail_key IS NOT NULL AND display_key IS NOT NULL
       AND published_at IS NOT NULL`,
    [eventId],
  );
  return Number(result.rows[0]?.count ?? 0);
}

export async function findPublishedPhotoAsset(
  photoId: string,
  variant: "thumbnail" | "display",
  client?: Queryable,
): Promise<PublicPhotoAsset | null> {
  const keyColumn = variant === "thumbnail" ? "thumbnail_key" : "display_key";
  const result = await database(client).query<AssetRow>(
    `SELECT ${keyColumn} AS object_key, original_name
     FROM photos
     WHERE id = $1 AND status = 'published' AND ${keyColumn} IS NOT NULL`,
    [photoId],
  );
  return result.rows[0]
    ? { objectKey: result.rows[0].object_key, originalName: result.rows[0].original_name }
    : null;
}

export async function findDownloadablePublicPhoto(
  photoId: string,
  client?: Queryable,
): Promise<PublicPhotoAsset | null> {
  const result = await database(client).query<AssetRow>(
    `SELECT p.original_key AS object_key, p.original_name
     FROM photos p
     JOIN events e ON e.id = p.event_id
     WHERE p.id = $1 AND p.status = 'published' AND e.public_downloads = true`,
    [photoId],
  );
  return result.rows[0]
    ? { objectKey: result.rows[0].object_key, originalName: result.rows[0].original_name }
    : null;
}

function database(client?: Queryable): Queryable {
  return client ?? getPool();
}

function encodeCursor(publishedAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ publishedAt: publishedAt.toISOString(), id }), "utf8").toString(
    "base64url",
  );
}

function decodeCursor(cursor: string): { publishedAt: string; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
      publishedAt?: unknown;
      id?: unknown;
    };
    if (
      typeof parsed.publishedAt !== "string" ||
      Number.isNaN(Date.parse(parsed.publishedAt)) ||
      typeof parsed.id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(parsed.id)
    ) {
      throw new Error("Invalid cursor");
    }
    return { publishedAt: parsed.publishedAt, id: parsed.id };
  } catch {
    throw new Error("Invalid cursor");
  }
}
