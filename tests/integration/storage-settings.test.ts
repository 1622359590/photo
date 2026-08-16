import { randomUUID } from "node:crypto";

import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runMigrations } from "../../packages/db/src/migrate";
import {
  lockStorageSettingsForSave,
  saveStorageSettings,
} from "../../packages/db/src/repositories/storage-settings";
import { decryptSecret, encryptSecret } from "../../packages/oss/src/settings-crypto";

const databaseUrl = process.env.DATABASE_URL;
const schema = `storage_settings_${randomUUID().replaceAll("-", "")}`;
const pool = databaseUrl ? new Pool({ connectionString: databaseUrl }) : undefined;
const masterKey = Buffer.alloc(32, 7);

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

describe("serialized storage settings", () => {
  it("serializes concurrent first saves around one stable settings ID and encryption AAD", async () => {
    async function save(secret: string, holdMilliseconds: number) {
      const client = await connect();
      await client.query("BEGIN");
      try {
        const state = await lockStorageSettingsForSave(client);
        const id = state.current?.id ?? randomUUID();
        if (holdMilliseconds > 0) {
          await client.query("SELECT pg_sleep($1)", [holdMilliseconds / 1_000]);
        }
        const saved = await saveStorageSettings({
          id,
          region: "oss-cn-hangzhou",
          endpoint: "https://oss-cn-hangzhou.aliyuncs.com",
          bucket: "team-photo",
          publicDomain: null,
          accessKeyId: "LTAI-example",
          secretEnvelope: encryptSecret(secret, masterKey, id),
          maxFileBytes: 500_000_000,
        }, client);
        await client.query("COMMIT");
        return saved;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }

    const firstSave = save("first-secret", 150);
    await new Promise((resolve) => setTimeout(resolve, 25));
    const secondSave = save("second-secret", 0);
    const [first, second] = await Promise.all([firstSave, secondSave]);

    expect(second.id).toBe(first.id);
    expect(decryptSecret(second.secretEnvelope, masterKey, second.id)).toBe("second-secret");
    const client = await connect();
    try {
      const rows = await client.query<{ count: string; id: string }>(
        "SELECT count(*)::text AS count, min(id::text) AS id FROM storage_settings",
      );
      expect(rows.rows[0]).toEqual({ count: "1", id: first.id });
    } finally {
      client.release();
    }
  });

  it("reports object-backed state once photos, jobs, or cleanup rows exist", async () => {
    const client = await connect();
    try {
      await client.query("BEGIN");
      expect((await lockStorageSettingsForSave(client)).hasObjectState).toBe(false);
      await client.query("ROLLBACK");
      const event = await client.query<{ id: string }>(
        "INSERT INTO events (slug, name, event_date) VALUES ($1, '活动', '2026-08-15') RETURNING id",
        [`storage-${randomUUID().slice(0, 8)}`],
      );
      await client.query(
        `INSERT INTO photos (event_id, original_key, original_name, original_content_type, original_size_bytes)
         VALUES ($1, $2, 'photo.jpg', 'image/jpeg', 100)`,
        [event.rows[0]!.id, `originals/${randomUUID()}/source`],
      );
      await client.query("BEGIN");
      expect((await lockStorageSettingsForSave(client)).hasObjectState).toBe(true);
      await client.query("ROLLBACK");
      await client.query("DELETE FROM events WHERE id = $1", [event.rows[0]!.id]);
    } finally {
      client.release();
    }
  });

  it("treats event cover and logo keys as object-backed storage state", async () => {
    const client = await connect();
    try {
      const event = await client.query<{ id: string }>(
        `INSERT INTO events (slug, name, event_date, desktop_cover_key)
         VALUES ($1, '带封面活动', '2026-08-15', 'events/cover.jpg') RETURNING id`,
        [`cover-state-${randomUUID().slice(0, 8)}`],
      );
      await client.query("BEGIN");
      expect((await lockStorageSettingsForSave(client)).hasObjectState).toBe(true);
      await client.query("ROLLBACK");
      await client.query("DELETE FROM events WHERE id = $1", [event.rows[0]!.id]);
    } finally {
      client.release();
    }
  });

  it("keeps storage frozen after a signed-upload fence even when the event disappears", async () => {
    const client = await connect();
    try {
      const event = await client.query<{ id: string }>(
        `INSERT INTO events (slug, name, event_date)
         VALUES ($1, '已签发上传', '2026-08-15') RETURNING id`,
        [`upload-grant-${randomUUID().slice(0, 8)}`],
      );
      await client.query("UPDATE storage_settings SET location_frozen_at = CURRENT_TIMESTAMP");
      await client.query("DELETE FROM events WHERE id = $1", [event.rows[0]!.id]);

      await client.query("BEGIN");
      expect((await lockStorageSettingsForSave(client)).hasObjectState).toBe(true);
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  });
});
