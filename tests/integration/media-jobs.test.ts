import { randomUUID } from "node:crypto";

import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runMigrations } from "../../packages/db/src/migrate";
import {
  completeJob,
  failJob,
  leaseNextJob,
  retryPhotoJob,
} from "../../packages/db/src/repositories/media-jobs";

const databaseUrl = process.env.DATABASE_URL;
const schema = `media_jobs_${randomUUID().replaceAll("-", "")}`;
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

async function createPhoto(client: PoolClient, suffix: string): Promise<{ photoId: string; jobId: string }> {
  const event = await client.query<{ id: string }>(
    `INSERT INTO events (name, slug, event_date)
     VALUES ($1, $2, '2026-08-14') RETURNING id`,
    [`活动 ${suffix}`, `event-${suffix}`],
  );
  const photo = await client.query<{ id: string }>(
    `INSERT INTO photos (event_id, original_key, original_name, original_content_type, original_size_bytes)
     VALUES ($1, $2, 'source.jpg', 'image/jpeg', 100) RETURNING id`,
    [event.rows[0]?.id, `originals/${suffix}/source.jpg`],
  );
  const job = await client.query<{ id: string }>(
    "INSERT INTO media_jobs (photo_id) VALUES ($1) RETURNING id",
    [photo.rows[0]?.id],
  );
  return { photoId: photo.rows[0]!.id, jobId: job.rows[0]!.id };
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

describe("media job repository", () => {
  it("leases different queued jobs to concurrent PostgreSQL clients", async () => {
    await inSchema(async (client) => {
      await createPhoto(client, "concurrent-a");
      await createPhoto(client, "concurrent-b");
    });

    const [first, second] = await Promise.all([
      inSchema((client) => leaseNextJob("worker-a", 30, client)),
      inSchema((client) => leaseNextJob("worker-b", 30, client)),
    ]);

    expect(first?.id).toBeTruthy();
    expect(second?.id).toBeTruthy();
    expect(first?.id).not.toBe(second?.id);
  });

  it("returns an expired processing job to the next worker", async () => {
    const original = await inSchema((client) => createPhoto(client, "expired"));
    const first = await inSchema((client) => leaseNextJob("worker-a", 1, client));
    expect(first?.id).toBe(original.jobId);

    await inSchema((client) =>
      client.query("UPDATE media_jobs SET lease_expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE id = $1", [original.jobId]),
    );
    const recovered = await inSchema((client) => leaseNextJob("worker-b", 30, client));

    expect(recovered).toMatchObject({ id: original.jobId, leaseOwner: "worker-b", status: "processing" });
  });

  it("publishes once when completion is delivered twice", async () => {
    const original = await inSchema((client) => createPhoto(client, "completion"));
    const leased = await inSchema((client) => leaseNextJob("worker-a", 30, client));
    expect(leased?.id).toBe(original.jobId);

    const result = { thumbnailKey: "derived/thumb.jpg", displayKey: "derived/display.jpg", width: 1600, height: 900 };
    expect(await inSchema((client) => completeJob(original.jobId, "worker-a", result, client))).toBe(true);
    const firstPublication = await inSchema((client) =>
      client.query<{ published_at: Date | null }>("SELECT published_at FROM photos WHERE id = $1", [original.photoId]),
    );
    expect(firstPublication.rows[0]?.published_at).toBeInstanceOf(Date);
    expect(await inSchema((client) => completeJob(original.jobId, "worker-a", result, client))).toBe(false);
    const duplicatePublication = await inSchema((client) =>
      client.query<{ published_at: Date | null }>("SELECT published_at FROM photos WHERE id = $1", [original.photoId]),
    );
    const published = await inSchema((client) =>
      client.query<{ count: string }>("SELECT count(*)::text AS count FROM photos WHERE status = 'published'"),
    );

    expect(published.rows[0]?.count).toBe("1");
    expect(duplicatePublication.rows[0]?.published_at).toEqual(firstPublication.rows[0]?.published_at);
  });

  it("rejects stale worker completion and failure after another worker re-leases the job", async () => {
    const original = await inSchema((client) => createPhoto(client, "stale-worker"));
    const first = await inSchema((client) => leaseNextJob("worker-a", 30, client));
    expect(first).toMatchObject({ id: original.jobId, leaseOwner: "worker-a", attempts: 1 });
    await inSchema((client) =>
      client.query("UPDATE media_jobs SET lease_expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE id = $1", [original.jobId]),
    );
    const second = await inSchema((client) => leaseNextJob("worker-b", 30, client));
    expect(second).toMatchObject({ id: original.jobId, leaseOwner: "worker-b", attempts: 2 });

    const staleResult = {
      thumbnailKey: "derived/event/photo/attempt-1-a-token/thumb.jpg",
      displayKey: "derived/event/photo/attempt-1-a-token/display.jpg",
      width: 1600,
      height: 900,
    };
    const winningResult = {
      thumbnailKey: "derived/event/photo/attempt-2-b-token/thumb.jpg",
      displayKey: "derived/event/photo/attempt-2-b-token/display.jpg",
      width: 1600,
      height: 900,
    };
    expect(staleResult.thumbnailKey).not.toBe(winningResult.thumbnailKey);
    expect(await inSchema((client) => completeJob(original.jobId, "worker-a", staleResult, client))).toBe(false);
    const beforeWinner = await inSchema((client) =>
      client.query<{ published_at: Date | null }>("SELECT published_at FROM photos WHERE id = $1", [original.photoId]),
    );
    expect(beforeWinner.rows[0]?.published_at).toBeNull();
    expect(await inSchema((client) => failJob(original.jobId, "worker-a", "图片处理失败", client))).toBe(false);
    expect(await inSchema((client) => completeJob(original.jobId, "worker-b", winningResult, client))).toBe(true);
    const published = await inSchema((client) => client.query<{
      thumbnail_key: string;
      display_key: string;
      status: string;
      published_at: Date | null;
    }>("SELECT thumbnail_key, display_key, status, published_at FROM photos WHERE id = $1", [original.photoId]));
    expect(published.rows[0]).toMatchObject({
      thumbnail_key: winningResult.thumbnailKey,
      display_key: winningResult.displayKey,
      status: "published",
    });
    expect(published.rows[0]?.published_at).toBeInstanceOf(Date);
  });

  it("fails permanently after three attempts and manual retry clears the error", async () => {
    const original = await inSchema((client) => createPhoto(client, "retry"));
    for (const workerId of ["worker-1", "worker-2", "worker-3"]) {
      const job = await inSchema((client) => leaseNextJob(workerId, 30, client));
      expect(job?.id).toBe(original.jobId);
      await inSchema((client) => failJob(original.jobId, workerId, "图片处理失败", client));
      if (workerId !== "worker-3") {
        await inSchema((client) =>
          client.query("UPDATE media_jobs SET available_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE id = $1", [original.jobId]),
        );
      }
    }

    const failed = await inSchema((client) =>
      client.query<{ status: string; safe_error: string }>("SELECT status, safe_error FROM photos WHERE id = $1", [original.photoId]),
    );
    expect(failed.rows[0]).toEqual({ status: "failed", safe_error: "图片处理失败" });

    await inSchema((client) => retryPhotoJob(original.photoId, client));
    const retried = await inSchema((client) =>
      client.query<{ status: string; safe_error: string | null; job_status: string }>(
        `SELECT p.status, p.safe_error, j.status AS job_status
         FROM photos p JOIN media_jobs j ON j.photo_id = p.id WHERE p.id = $1`,
        [original.photoId],
      ),
    );
    expect(retried.rows[0]).toEqual({ status: "uploaded", safe_error: null, job_status: "queued" });
  });
});
