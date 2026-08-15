import { randomUUID } from "node:crypto";

import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runMigrations } from "../../packages/db/src/migrate";
import { setPhotoVisibility } from "../../packages/db/src/repositories/media-jobs";
import {
  listPublishedPhotos,
  listPublishedPhotosAfter,
} from "../../packages/db/src/repositories/public-gallery";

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
  it("moves a restored old hidden photo to the publication head while hiding preserves its timestamp", async () => {
    const fixture = await inSchema(async (client) => {
      const event = await client.query<{ id: string }>(
        `INSERT INTO events (name, slug, event_date)
         VALUES ('恢复发布', 'restored-publication', '2026-08-14') RETURNING id`,
      );
      const eventId = event.rows[0]!.id;
      const hidden = await client.query<{ id: string; published_at: Date }>(
        `INSERT INTO photos (
           event_id, original_key, original_name, original_content_type, original_size_bytes,
           thumbnail_key, display_key, width, height, status, created_at, published_at
         ) VALUES (
           $1, 'originals/restored.jpg', 'restored.jpg', 'image/jpeg', 100,
           'thumbs/restored.jpg', 'display/restored.jpg', 1200, 800, 'hidden',
           '2020-01-01T00:00:00Z', '2020-01-01T00:00:00Z'
         ) RETURNING id, published_at`,
        [eventId],
      );
      await client.query(
        `INSERT INTO photos (
           event_id, original_key, original_name, original_content_type, original_size_bytes,
           thumbnail_key, display_key, width, height, status, published_at
         ) VALUES
           ($1, 'originals/newer-a.jpg', 'newer-a.jpg', 'image/jpeg', 100,
            'thumbs/newer-a.jpg', 'display/newer-a.jpg', 1200, 800, 'published', CURRENT_TIMESTAMP - INTERVAL '2 seconds'),
           ($1, 'originals/newer-b.jpg', 'newer-b.jpg', 'image/jpeg', 100,
            'thumbs/newer-b.jpg', 'display/newer-b.jpg', 1200, 800, 'published', CURRENT_TIMESTAMP - INTERVAL '1 second')`,
        [eventId],
      );
      return {
        eventId,
        hiddenId: hidden.rows[0]!.id,
        originalPublishedAt: hidden.rows[0]!.published_at,
      };
    });

    expect(await inSchema((client) => setPhotoVisibility(fixture.hiddenId, true, client))).toBe(true);
    const restored = await inSchema((client) => listPublishedPhotos(fixture.eventId, null, 60, client));
    expect(restored.photos[0]?.id).toBe(fixture.hiddenId);
    expect(restored.photos[0]?.publishedAt.getTime()).toBeGreaterThan(fixture.originalPublishedAt.getTime());

    expect(await inSchema((client) => setPhotoVisibility(fixture.hiddenId, false, client))).toBe(true);
    const hiddenAgain = await inSchema((client) =>
      client.query<{ published_at: Date }>("SELECT published_at FROM photos WHERE id = $1", [fixture.hiddenId]),
    );
    expect(hiddenAgain.rows[0]?.published_at).toEqual(restored.photos[0]?.publishedAt);
  });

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

  it("exhausts every publication newer than a high-water cursor even when a known republished photo is the head", async () => {
    const fixture = await inSchema(async (client) => {
      const event = await client.query<{ id: string }>(
        `INSERT INTO events (name, slug, event_date)
         VALUES ('高水位发布', $1, '2026-08-14') RETURNING id`,
        [`high-water-${randomUUID().slice(0, 8)}`],
      );
      const known = await client.query<{ id: string }>(
        `INSERT INTO photos (
          event_id, original_key, original_name, original_content_type, original_size_bytes,
          thumbnail_key, display_key, width, height, status, published_at
        ) VALUES ($1, $2, 'known.jpg', 'image/jpeg', 100, $3, $4, 1200, 800,
          'published', CURRENT_TIMESTAMP - INTERVAL '1 minute') RETURNING id`,
        [event.rows[0]!.id, `originals/${randomUUID()}`, `thumbs/${randomUUID()}`, `display/${randomUUID()}`],
      );
      return { eventId: event.rows[0]!.id, knownId: known.rows[0]!.id };
    });
    const initial = await inSchema((client) => listPublishedPhotos(fixture.eventId, null, 60, client));
    expect(initial.highWaterCursor).toBeTruthy();

    const unseenId = await inSchema(async (client) => {
      const unseen = await client.query<{ id: string }>(
        `INSERT INTO photos (
          event_id, original_key, original_name, original_content_type, original_size_bytes,
          thumbnail_key, display_key, width, height, status, published_at
        ) VALUES ($1, $2, 'unseen.jpg', 'image/jpeg', 100, $3, $4, 1200, 800,
          'published', CURRENT_TIMESTAMP) RETURNING id`,
        [fixture.eventId, `originals/${randomUUID()}`, `thumbs/${randomUUID()}`, `display/${randomUUID()}`],
      );
      await client.query("SELECT pg_sleep(0.01)");
      await setPhotoVisibility(fixture.knownId, false, client);
      await setPhotoVisibility(fixture.knownId, true, client);
      return unseen.rows[0]!.id;
    });

    const first = await inSchema((client) =>
      listPublishedPhotosAfter(fixture.eventId, initial.highWaterCursor!, null, 1, client),
    );
    const second = await inSchema((client) =>
      listPublishedPhotosAfter(fixture.eventId, initial.highWaterCursor!, first.nextCursor, 1, client),
    );

    expect(first.photos.map((photo) => photo.id)).toEqual([fixture.knownId]);
    expect(second.photos.map((photo) => photo.id)).toEqual([unseenId]);
    expect(second.nextCursor).toBeNull();
    expect(first.highWaterCursor).not.toBe(initial.highWaterCursor);
  });
});
