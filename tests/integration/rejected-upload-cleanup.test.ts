import { randomUUID } from "node:crypto";

import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runMigrations } from "../../packages/db/src/migrate";
import {
  completeRejectedUploadCleanup,
  enqueueRejectedUploadCleanup,
  leaseNextRejectedUploadCleanup,
  rescheduleRejectedUploadCleanup,
} from "../../packages/db/src/repositories/rejected-upload-cleanup";

const databaseUrl = process.env.DATABASE_URL;
const schema = `rejected_cleanup_${randomUUID().replaceAll("-", "")}`;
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

describe("rejected upload cleanup repository", () => {
  it("upserts a single retryable cleanup record for the exact rejected object key", async () => {
    await inSchema(async (client) => {
      const settings = "00000000-0000-4000-8000-000000000011";
      await client.query(
        `INSERT INTO storage_settings (
          id, region, endpoint, bucket, access_key_id, secret_nonce, secret_ciphertext, secret_auth_tag, max_file_bytes
        ) VALUES ($1, 'region', 'endpoint', 'bucket', 'key', '\\x00', '\\x00', '\\x00', 100)`,
        [settings],
      );
      await enqueueRejectedUploadCleanup(
        { objectKey: "originals/event-1/rejected/source", storageSettingsId: settings, safeError: "immediate delete failed" },
        client,
      );
      await enqueueRejectedUploadCleanup(
        { objectKey: "originals/event-1/rejected/source", storageSettingsId: settings, safeError: "immediate delete failed" },
        client,
      );
      const { rows } = await client.query<{ count: string; attempts: number; available_at: Date }>(
        "SELECT count(*)::text AS count, max(attempts)::int AS attempts, max(available_at) AS available_at FROM rejected_upload_cleanups",
      );
      expect(rows[0]).toMatchObject({ count: "1", attempts: 2, available_at: expect.any(Date) });
    });
  });

  it("reclaims an expired cleanup lease and rejects the previous owner's completion or reschedule", async () => {
    await inSchema(async (client) => {
      const settings = "00000000-0000-4000-8000-000000000011";
      const created = await enqueueRejectedUploadCleanup(
        { objectKey: "originals/event-2/rejected/source", storageSettingsId: settings, safeError: "delete failed" },
        client,
      );
      await client.query("UPDATE rejected_upload_cleanups SET status = 'completed' WHERE id <> $1", [created.id]);
      const first = await leaseNextRejectedUploadCleanup(
        { leaseOwner: "worker-a", leaseExpiresAt: new Date(Date.now() + 60_000) },
        client,
      );
      expect(first).toMatchObject({ id: created.id, leaseOwner: "worker-a" });
      await client.query(
        "UPDATE rejected_upload_cleanups SET lease_expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE id = $1",
        [created.id],
      );
      const recovered = await leaseNextRejectedUploadCleanup(
        { leaseOwner: "worker-b", leaseExpiresAt: new Date(Date.now() + 60_000) },
        client,
      );
      expect(recovered).toMatchObject({ id: created.id, leaseOwner: "worker-b", status: "processing" });
      expect(await completeRejectedUploadCleanup({ id: created.id, leaseOwner: "worker-a" }, client)).toBe(false);
      expect(await rescheduleRejectedUploadCleanup({
        id: created.id,
        leaseOwner: "worker-a",
        availableAt: new Date(),
        safeError: "stale worker",
      }, client)).toBe(false);
      expect(await completeRejectedUploadCleanup({ id: created.id, leaseOwner: "worker-b" }, client)).toBe(true);
    });
  });
});
