import { randomUUID } from "node:crypto";

import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runMigrations } from "../../packages/db/src/migrate";
import { deleteEvent } from "../../packages/db/src/repositories/events";

const databaseUrl = process.env.DATABASE_URL;
const schema = `event_deletion_${randomUUID().replaceAll("-", "")}`;
const pool = databaseUrl ? new Pool({ connectionString: databaseUrl }) : undefined;

async function connect(): Promise<PoolClient> {
  if (!pool) throw new Error("DATABASE_URL is required for the PostgreSQL integration test");
  const client = await pool.connect();
  await client.query(`SET search_path TO ${schema}`);
  return client;
}

beforeAll(async () => {
  if (!pool) return;
  await pool.query(`CREATE SCHEMA ${schema}`);
  const client = await connect();
  try {
    await runMigrations(client);
  } finally {
    client.release();
  }
});

afterAll(async () => {
  if (!pool) return;
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await pool.end();
});

describe("event deletion", () => {
  it("cascades database children and retains all OSS keys as pending private cleanup", async () => {
    const client = await connect();
    try {
      const settingsId = randomUUID();
      await client.query(
        `INSERT INTO storage_settings (
          id, region, endpoint, bucket, access_key_id,
          secret_nonce, secret_ciphertext, secret_auth_tag
        ) VALUES ($1, 'oss-cn-hangzhou', 'https://oss.invalid', 'team-photo', 'LTAI', $2, $3, $4)`,
        [settingsId, Buffer.alloc(12), Buffer.from("ciphertext"), Buffer.alloc(16)],
      );
      const event = await client.query<{ id: string }>(
        `INSERT INTO events (
          slug, name, event_date, desktop_cover_key, mobile_cover_key, logo_key
        ) VALUES (
          $1, '待删除活动', '2026-08-15',
          'events/delete/desktop.jpg', 'events/delete/mobile.jpg', 'events/delete/logo.png'
        ) RETURNING id`,
        [`delete-${randomUUID().slice(0, 8)}`],
      );
      const eventId = event.rows[0]!.id;
      await client.query(
        "INSERT INTO upload_tokens (event_id, token_hash) VALUES ($1, 'token-hash')",
        [eventId],
      );
      const photo = await client.query<{ id: string }>(
        `INSERT INTO photos (
          event_id, original_key, original_name, original_content_type, original_size_bytes,
          thumbnail_key, display_key
        ) VALUES ($1, 'originals/event/source', 'photo.jpg', 'image/jpeg', 100,
          'derived/event/thumb.jpg', 'derived/event/display.jpg') RETURNING id`,
        [eventId],
      );
      await client.query("INSERT INTO media_jobs (photo_id) VALUES ($1)", [photo.rows[0]!.id]);

      expect(await deleteEvent(eventId, client)).toBe(true);

      const children = await client.query<{ events: string; tokens: string; photos: string; jobs: string }>(
        `SELECT
          (SELECT count(*)::text FROM events) AS events,
          (SELECT count(*)::text FROM upload_tokens) AS tokens,
          (SELECT count(*)::text FROM photos) AS photos,
          (SELECT count(*)::text FROM media_jobs) AS jobs`,
      );
      expect(children.rows[0]).toEqual({ events: "0", tokens: "0", photos: "0", jobs: "0" });
      const cleanup = await client.query<{ object_key: string; storage_settings_id: string }>(
        `SELECT object_key, storage_settings_id
         FROM rejected_upload_cleanups ORDER BY object_key`,
      );
      expect(cleanup.rows).toEqual([
        { object_key: "derived/event/display.jpg", storage_settings_id: settingsId },
        { object_key: "derived/event/thumb.jpg", storage_settings_id: settingsId },
        { object_key: "events/delete/desktop.jpg", storage_settings_id: settingsId },
        { object_key: "events/delete/logo.png", storage_settings_id: settingsId },
        { object_key: "events/delete/mobile.jpg", storage_settings_id: settingsId },
        { object_key: "originals/event/source", storage_settings_id: settingsId },
      ]);
    } finally {
      client.release();
    }
  });
});
