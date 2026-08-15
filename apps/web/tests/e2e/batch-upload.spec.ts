import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import { expect, test } from "@playwright/test";
import { Pool } from "pg";

import { encryptSecret, masterKeyFromBase64 } from "../../../../packages/oss/src/settings-crypto";
import { createUploadReceipt, uploadSessionKeyFromBase64 } from "../../src/server/uploads/token";

const databaseUrl = process.env.DATABASE_URL;

test("real batch APIs isolate a failed OSS PUT and preserve concurrent event sessions", async ({ page, context }) => {
  if (!databaseUrl) throw new Error("DATABASE_URL is required for the batch-upload E2E test");
  const masterKeyEncoded = process.env.OSS_MASTER_KEY_B64;
  const sessionKeyEncoded = process.env.UPLOAD_SESSION_KEY_B64;
  if (!masterKeyEncoded || !sessionKeyEncoded) throw new Error("OSS and upload-session keys are required");

  const fakeOss = await startFakeOss();
  const pool = new Pool({ connectionString: databaseUrl });
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const firstSlug = `batch-${suffix}`;
  const secondSlug = `parallel-${suffix}`;
  const pausedSlug = `paused-${suffix}`;
  const settingsBefore = (await pool.query("SELECT * FROM storage_settings WHERE singleton = true")).rows[0] as
    | Record<string, unknown>
    | undefined;
  const signPayloads: Array<{
    request: { eventSlug: string; fileName: string; contentType: string; sizeBytes: number };
    response: {
      objectKey: string;
      expiresAt: string;
      receipt: string;
    };
  }> = [];

  try {
    const events = await pool.query<{ id: string; slug: string }>(
      `INSERT INTO events (
        slug, name, description, event_date, location, desktop_cover_key, mobile_cover_key,
        logo_key, theme_color, accepting_uploads, public_downloads
      ) VALUES
        ($1, '批量上传', '', '2026-08-15', '', '', '', '', '#111827', true, true),
        ($2, '并行上传', '', '2026-08-15', '', '', '', '', '#111827', true, true),
        ($3, '已暂停上传', '', '2026-08-15', '', '', '', '', '#111827', false, true)
      RETURNING id, slug`,
      [firstSlug, secondSlug, pausedSlug],
    );
    const eventBySlug = new Map(events.rows.map((event) => [event.slug, event.id]));
    const firstEventId = eventBySlug.get(firstSlug)!;
    const secondEventId = eventBySlug.get(secondSlug)!;
    const tokens = new Map([
      [firstSlug, "first-event-staff-token"],
      [secondSlug, "second-event-staff-token"],
      [pausedSlug, "paused-event-staff-token"],
    ]);
    for (const [slug, token] of tokens) {
      await pool.query(
        "INSERT INTO upload_tokens (event_id, token_hash) VALUES ($1, $2)",
        [eventBySlug.get(slug), createHash("sha256").update(token).digest("hex")],
      );
    }
    const settingsId = randomUUID();
    const envelope = encryptSecret("fake-oss-secret", masterKeyFromBase64(masterKeyEncoded), settingsId);
    await pool.query(
      `INSERT INTO storage_settings (
        id, singleton, region, endpoint, bucket, public_domain, access_key_id,
        secret_nonce, secret_ciphertext, secret_auth_tag, max_file_bytes
      ) VALUES ($1, true, 'oss-test', $2, 'team-photo', NULL, 'fake-access-key', $3, $4, $5, 500000000)
      ON CONFLICT (singleton) DO UPDATE SET
        id = EXCLUDED.id, region = EXCLUDED.region, endpoint = EXCLUDED.endpoint,
        bucket = EXCLUDED.bucket, public_domain = EXCLUDED.public_domain,
        access_key_id = EXCLUDED.access_key_id, secret_nonce = EXCLUDED.secret_nonce,
        secret_ciphertext = EXCLUDED.secret_ciphertext, secret_auth_tag = EXCLUDED.secret_auth_tag,
        max_file_bytes = EXCLUDED.max_file_bytes`,
      [
        settingsId,
        fakeOss.endpoint,
        Buffer.from(envelope.nonce, "base64"),
        Buffer.from(envelope.ciphertext, "base64"),
        Buffer.from(envelope.authTag, "base64"),
      ],
    );

    const captureSignedResponse = async (response: import("@playwright/test").Response) => {
      if (!response.url().includes("/api/uploads/sign") || !response.ok()) return;
      signPayloads.push({
        request: response.request().postDataJSON() as typeof signPayloads[number]["request"],
        response: await response.json() as typeof signPayloads[number]["response"],
      });
    };
    page.on("response", captureSignedResponse);

    const secondPage = await context.newPage();
    secondPage.on("response", captureSignedResponse);
    await Promise.all([
      page.goto(`/u/${firstSlug}#token=${tokens.get(firstSlug)}`),
      secondPage.goto(`/u/${secondSlug}#token=${tokens.get(secondSlug)}`),
    ]);
    await expect(page).toHaveURL(new RegExp(`/u/${firstSlug}$`));
    await expect(secondPage).toHaveURL(new RegExp(`/u/${secondSlug}$`));

    await expect.poll(async () => (await context.cookies())
      .filter((cookie) => cookie.name.startsWith("team_photo_upload_session_"))
      .map((cookie) => cookie.name)
      .sort()).toEqual([
      `team_photo_upload_session_${firstSlug}`,
      `team_photo_upload_session_${secondSlug}`,
    ]);
    const uploadCookies = (await context.cookies()).filter((cookie) =>
      cookie.name.startsWith("team_photo_upload_session_"),
    );
    expect(uploadCookies.every((cookie) => cookie.httpOnly && cookie.secure && cookie.sameSite === "Lax")).toBe(true);

    await Promise.all([
      page.getByLabel("选择照片").setInputFiles([
        { name: "a.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(2_048, 1) },
        { name: "b.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(2_048, 2) },
        { name: "c.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(2_048, 3) },
      ]),
      secondPage.getByLabel("选择照片").setInputFiles({
        name: "parallel.jpg",
        mimeType: "image/jpeg",
        buffer: Buffer.alloc(1_024, 4),
      }),
    ]);

    const queue = page.getByLabel("上传队列");
    await expect(queue.getByText("a.jpg").locator("..")).toContainText("100%");
    await expect(queue.getByText("c.jpg").locator("..")).toContainText("100%");
    await expect(queue.getByText("b.jpg").locator("..")).toContainText("上传失败");
    await expect(secondPage.getByLabel("上传队列").getByText("parallel.jpg").locator("..")).toContainText("100%");

    await queue.getByText("b.jpg").locator("..").getByRole("button", { name: "重试" }).click();
    await expect(queue.getByText("b.jpg").locator("..")).toContainText("100%");

    const signCounts = new Map<string, number>();
    for (const signed of signPayloads) {
      signCounts.set(signed.request.fileName, (signCounts.get(signed.request.fileName) ?? 0) + 1);
      expect(signed.response.receipt).toBe(createUploadReceipt({
        eventId: eventBySlug.get(signed.request.eventSlug)!,
        objectKey: signed.response.objectKey,
        fileName: signed.request.fileName,
        contentType: signed.request.contentType,
        sizeBytes: signed.request.sizeBytes,
        expiresAt: signed.response.expiresAt,
        key: uploadSessionKeyFromBase64(sessionKeyEncoded),
      }));
    }
    expect(signCounts).toEqual(new Map([
      ["a.jpg", 1],
      ["b.jpg", 2],
      ["c.jpg", 1],
      ["parallel.jpg", 1],
    ]));

    const rows = await pool.query<{ event_id: string; photo_count: string; job_count: string }>(
      `SELECT p.event_id, count(DISTINCT p.id)::text AS photo_count,
        count(DISTINCT j.id)::text AS job_count
       FROM photos p JOIN media_jobs j ON j.photo_id = p.id
       WHERE p.event_id = ANY($1::uuid[])
       GROUP BY p.event_id`,
      [[firstEventId, secondEventId]],
    );
    const counts = new Map(rows.rows.map((row) => [row.event_id, row]));
    expect(counts.get(firstEventId)).toMatchObject({ photo_count: "3", job_count: "3" });
    expect(counts.get(secondEventId)).toMatchObject({ photo_count: "1", job_count: "1" });
    expect(fakeOss.headKeys.size).toBe(4);
    expect(fakeOss.failedBodies).toBe(1);

    await page.goto(`/u/${pausedSlug}#token=${tokens.get(pausedSlug)}`);
    await expect(page.getByText("当前活动已暂停上传")).toBeVisible();
  } finally {
    await pool.query("DELETE FROM events WHERE slug = ANY($1::text[])", [[firstSlug, secondSlug, pausedSlug]]);
    if (settingsBefore) {
      await restoreStorageSettings(pool, settingsBefore);
    } else {
      await pool.query("DELETE FROM storage_settings WHERE singleton = true");
    }
    await pool.end();
    await fakeOss.close();
  }
});

async function startFakeOss(): Promise<{
  endpoint: string;
  headKeys: Set<string>;
  failedBodies: number;
  close(): Promise<void>;
}> {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  const headKeys = new Set<string>();
  let failedBodies = 0;
  const server = createServer(async (request, response) => {
    applyCors(response);
    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }
    const key = decodeURIComponent(new URL(request.url ?? "/", "http://fake-oss").pathname.slice(1));
    if (request.method === "PUT") {
      const body = await requestBody(request);
      if (body[0] === 2 && failedBodies === 0) {
        failedBodies += 1;
        response.writeHead(503).end("injected failure");
        return;
      }
      objects.set(key, {
        body,
        contentType: request.headers["content-type"] ?? "application/octet-stream",
      });
      response.writeHead(200, { ETag: `"${createHash("md5").update(body).digest("hex")}"` }).end();
      return;
    }
    if (request.method === "HEAD") {
      const stored = objects.get(key);
      if (!stored) {
        response.writeHead(404).end();
        return;
      }
      headKeys.add(key);
      response.writeHead(200, {
        "Content-Length": String(stored.body.length),
        "Content-Type": stored.contentType,
        ETag: `"${createHash("md5").update(stored.body).digest("hex")}"`,
        "x-oss-request-id": randomUUID(),
      }).end();
      return;
    }
    if (request.method === "DELETE") {
      objects.delete(key);
      response.writeHead(204).end();
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "localhost", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not bind fake OSS server");
  return {
    endpoint: `http://localhost:${address.port}`,
    headKeys,
    get failedBodies() { return failedBodies; },
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

function applyCors(response: ServerResponse): void {
  response.setHeader("Access-Control-Allow-Origin", "http://localhost:3100");
  response.setHeader("Access-Control-Allow-Methods", "PUT, HEAD, GET, DELETE, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
  response.setHeader("Access-Control-Expose-Headers", "ETag");
}

async function requestBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function restoreStorageSettings(pool: Pool, value: Record<string, unknown>): Promise<void> {
  await pool.query(
    `UPDATE storage_settings SET id = $1, region = $2, endpoint = $3, bucket = $4,
      public_domain = $5, access_key_id = $6, secret_nonce = $7, secret_ciphertext = $8,
      secret_auth_tag = $9, max_file_bytes = $10, created_at = $11, updated_at = $12
     WHERE singleton = true`,
    [
      value.id, value.region, value.endpoint, value.bucket, value.public_domain,
      value.access_key_id, value.secret_nonce, value.secret_ciphertext, value.secret_auth_tag,
      value.max_file_bytes, value.created_at, value.updated_at,
    ],
  );
}
