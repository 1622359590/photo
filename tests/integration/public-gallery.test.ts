import { randomUUID } from "node:crypto";

import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runMigrations } from "../../packages/db/src/migrate";
import { listPublishedPhotos } from "../../packages/db/src/repositories/public-gallery";

const databaseUrl = process.env.DATABASE_URL;
const schema = `public_gallery_${randomUUID().replaceAll("-", "")}`;
const pool = databaseUrl ? new Pool({ connectionString: databaseUrl }) : undefined;

async function inSchema<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  if (!pool) throw new Error("DATABASE_URL is required for the PostgreSQL integration test");
  const client = await pool.connect();
  try {
    await client.query(`SET search_path TO ${schema}`);
    return await fn(client);
  } finally {
    client.release();
  }
}

beforeAll(async () => {
  if (!pool) return;
  await pool.query(`CREATE SCHEMA ${schema}`);
  await inSchema(runMigrations);
});

afterAll(async () => {
  if (!pool) return;
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await pool.end();
});

describe("public gallery repository", () => {
  it("pages by publication time so a late-published old upload is first and no rows are skipped", async () => {
    const { eventId, ids, lateId } = await inSchema(async (client) => {
      const event = await client.query<{ id: string }>(
        `INSERT INTO events (name, slug, event_date)
         VALUES ('发布顺序', 'publication-order', '2026-08-14') RETURNING id`,
      );
      const eventId = event.rows[0]!.id;
      const ids: string[] = [];
      for (let index = 0; index < 61; index += 1) {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO photos (
             event_id, original_key, original_name, original_content_type, original_size_bytes,
             thumbnail_key, display_key, width, height, status, created_at, published_at
           ) VALUES (
             $1, $2, $3, 'image/jpeg', 100, $4, $5, 1600, 900, 'published',
             CURRENT_TIMESTAMP - ($6 * INTERVAL '1 day'),
             CURRENT_TIMESTAMP - ($6 * INTERVAL '1 second')
           ) RETURNING id`,
          [eventId, `originals/${index}.jpg`, `${index}.jpg`, `thumbs/${index}.jpg`, `display/${index}.jpg`, index + 1],
        );
        ids.push(inserted.rows[0]!.id);
      }
      const late = await client.query<{ id: string }>(
        `INSERT INTO photos (
           event_id, original_key, original_name, original_content_type, original_size_bytes,
           thumbnail_key, display_key, width, height, status, created_at, published_at
         ) VALUES (
           $1, 'originals/late.jpg', 'late.jpg', 'image/jpeg', 100,
           'thumbs/late.jpg', 'display/late.jpg', 1200, 1800, 'published',
           CURRENT_TIMESTAMP - INTERVAL '10 years', CURRENT_TIMESTAMP
         ) RETURNING id`,
        [eventId],
      );
      return { eventId, ids, lateId: late.rows[0]!.id };
    });

    const first = await inSchema((client) => listPublishedPhotos(eventId, null, 60, client));
    const second = await inSchema((client) => listPublishedPhotos(eventId, first.nextCursor, 60, client));

    expect(first.photos).toHaveLength(60);
    expect(first.photos[0]?.id).toBe(lateId);
    expect(second.photos).toHaveLength(2);
    expect(new Set([...first.photos, ...second.photos].map((photo) => photo.id))).toEqual(new Set([...ids, lateId]));
    expect(second.nextCursor).toBeNull();
  });
});
