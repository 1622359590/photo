import type { Pool, PoolClient } from "pg";

import { getPool } from "../client";

type Queryable = Pool | PoolClient;

export type PublicGalleryPhoto = {
  id: string;
  width: number;
  height: number;
  createdAt: Date;
};

export type PublishedPhotoPage = {
  photos: PublicGalleryPhoto[];
  nextCursor: string | null;
};

export type PublicPhotoAsset = {
  objectKey: string;
  originalName: string;
};

type PublicPhotoRow = {
  id: string;
  width: number;
  height: number;
  created_at: Date;
};

type AssetRow = {
  object_key: string;
  original_name: string;
};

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
    ? `AND (created_at, id) < ($3::timestamptz, $4::uuid)`
    : "";
  if (decoded) values.push(decoded.createdAt, decoded.id);
  const result = await database(client).query<PublicPhotoRow>(
    `SELECT id, width, height, created_at
     FROM photos
     WHERE event_id = $1 AND status = 'published'
       AND width > 0 AND height > 0
       AND thumbnail_key IS NOT NULL AND display_key IS NOT NULL
       ${cursorClause}
     ORDER BY created_at DESC, id DESC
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
      createdAt: row.created_at,
    })),
    nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : null,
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
       AND thumbnail_key IS NOT NULL AND display_key IS NOT NULL`,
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

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id }), "utf8").toString(
    "base64url",
  );
}

function decodeCursor(cursor: string): { createdAt: string; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
      createdAt?: unknown;
      id?: unknown;
    };
    if (
      typeof parsed.createdAt !== "string" ||
      Number.isNaN(Date.parse(parsed.createdAt)) ||
      typeof parsed.id !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(parsed.id)
    ) {
      throw new Error("Invalid cursor");
    }
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch {
    throw new Error("Invalid cursor");
  }
}
