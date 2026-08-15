import { randomUUID } from "node:crypto";

import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { runMigrations } from "../../packages/db/src/migrate";
import {
  createEvent,
  getEventBySlug,
  updateEvent,
} from "../../packages/db/src/repositories/events";

const databaseUrl = process.env.DATABASE_URL;
const schema = `mvp_core_${randomUUID().replaceAll("-", "")}`;
const pool = databaseUrl ? new Pool({ connectionString: databaseUrl }) : undefined;

async function withIsolatedSchema<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  if (!pool) {
    throw new Error("DATABASE_URL is required for the PostgreSQL integration test");
  }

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
  await withIsolatedSchema(runMigrations);
});

afterAll(async () => {
  if (!pool) return;
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await pool.end();
});

beforeEach(async () => {
  await withIsolatedSchema((client) => client.query("TRUNCATE events, admins CASCADE"));
});

describe("MVP core schema", () => {
  it("creates, reads, and updates every event presentation field", async () => {
    await withIsolatedSchema(async (client) => {
      const created = await createEvent(
        {
          slug: "spring-show",
          name: "春季发布会",
          description: "首场活动",
          eventDate: "2026-03-20",
          location: "北京",
          desktopCoverKey: "events/spring/desktop.jpg",
          mobileCoverKey: "events/spring/mobile.jpg",
          logoKey: "events/spring/logo.svg",
          themeColor: "#123456",
          acceptingUploads: true,
          publicDownloads: false,
        },
        client,
      );
      expect(await getEventBySlug("spring-show", client)).toMatchObject({
        ...created,
        eventDate: "2026-03-20",
      });

      const updated = await updateEvent(
        created.id,
        {
          ...created,
          name: "春季发布会（更新）",
          description: "更新后的活动说明",
          eventDate: "2026-03-21",
          location: "杭州",
          desktopCoverKey: "events/spring/desktop-v2.jpg",
          mobileCoverKey: "events/spring/mobile-v2.jpg",
          logoKey: "events/spring/logo-v2.svg",
          themeColor: "#654321",
          acceptingUploads: false,
          publicDownloads: true,
        },
        client,
      );
      expect(updated).toMatchObject({
        name: "春季发布会（更新）",
        description: "更新后的活动说明",
        eventDate: "2026-03-21",
        location: "杭州",
        desktopCoverKey: "events/spring/desktop-v2.jpg",
        mobileCoverKey: "events/spring/mobile-v2.jpg",
        logoKey: "events/spring/logo-v2.svg",
        themeColor: "#654321",
        acceptingUploads: false,
        publicDownloads: true,
      });
    });
  });

  it("keeps per-event covers distinct and rejects duplicate slugs", async () => {
    await withIsolatedSchema(async (client) => {
      await client.query(
        "INSERT INTO admins (username, password_hash) VALUES ($1, $2)",
        ["admin", "argon2id-hash"],
      );

      const insertEvent = (slug: string, coverKey: string) =>
        client.query(
          `INSERT INTO events (
            slug, name, description, event_date, location,
            desktop_cover_key, mobile_cover_key, logo_key, theme_color,
            accepting_uploads, public_downloads
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            slug,
            slug === "summer" ? "夏季发布会" : "冬季年会",
            "活动说明",
            "2026-08-15",
            "上海",
            coverKey,
            `${coverKey}.mobile`,
            `${coverKey}.logo`,
            "#111827",
            true,
            true,
          ],
        );

      await insertEvent("summer", "events/summer/cover.jpg");
      await insertEvent("winter", "events/winter/cover.jpg");

      const { rows } = await client.query<{ cover_key: string }>(
        "SELECT desktop_cover_key AS cover_key FROM events ORDER BY slug",
      );
      expect(rows.map((row) => row.cover_key)).toEqual([
        "events/summer/cover.jpg",
        "events/winter/cover.jpg",
      ]);

      await expect(insertEvent("summer", "events/summer/next.jpg")).rejects.toMatchObject({
        code: "23505",
      });
    });
  });
});
