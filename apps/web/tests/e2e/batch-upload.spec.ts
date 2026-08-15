import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import { Pool } from "pg";

const databaseUrl = process.env.DATABASE_URL;

test("browser batch upload isolates a failed OSS PUT and re-signs only that file", async ({ page }) => {
  if (!databaseUrl) throw new Error("DATABASE_URL is required for the batch-upload E2E test");
  const pool = new Pool({ connectionString: databaseUrl });
  const slug = `batch-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const pausedSlug = `paused-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const signCalls = new Map<string, number>();
  const putCalls = new Map<string, number>();
  try {
    await pool.query(
      `INSERT INTO events (
        slug, name, description, event_date, location, desktop_cover_key, mobile_cover_key,
        logo_key, theme_color, accepting_uploads, public_downloads
      ) VALUES ($1, $2, '', '2026-08-15', '', '', '', '', '#111827', true, true)`,
      [slug, "批量上传"],
    );
    await pool.query(
      `INSERT INTO events (
        slug, name, description, event_date, location, desktop_cover_key, mobile_cover_key,
        logo_key, theme_color, accepting_uploads, public_downloads
      ) VALUES ($1, $2, '', '2026-08-15', '', '', '', '', '#111827', false, true)`,
      [pausedSlug, "已暂停上传"],
    );
    await page.route("**/api/uploads/bootstrap", async (route) => route.fulfill({ json: { event: { slug, acceptingUploads: true } } }));
    await page.route("**/api/uploads/sign", async (route) => {
      const body = route.request().postDataJSON() as { fileName: string; contentType: string; sizeBytes: number };
      const call = (signCalls.get(body.fileName) ?? 0) + 1;
      signCalls.set(body.fileName, call);
      await route.fulfill({
        json: {
          objectKey: `originals/${body.fileName}/${call}`,
          url: `https://fake-oss.test/${body.fileName}/${call}`,
          headers: { "Content-Type": body.contentType },
          expiresAt: "2099-01-01T00:00:00.000Z",
          receipt: `receipt-${body.fileName}-${call}`,
        },
      });
    });
    await page.route("**/api/uploads/complete", async (route) => route.fulfill({ status: 201, json: { photo: {} } }));
    await page.route("https://fake-oss.test/**", async (route) => {
      const name = route.request().url().split("/").at(-2) ?? "";
      const call = (putCalls.get(name) ?? 0) + 1;
      putCalls.set(name, call);
      await route.fulfill({ status: name === "b.jpg" && call === 1 ? 503 : 200 });
    });

    await page.goto(`/u/${slug}#token=staff-token`);
    await expect(page).toHaveURL(new RegExp(`/u/${slug}$`));
    await page.getByLabel("选择照片").setInputFiles([
      { name: "a.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(2_048, 1) },
      { name: "b.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(2_048, 2) },
      { name: "c.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(2_048, 3) },
    ]);

    const queue = page.getByLabel("上传队列");
    await expect(queue.getByText("a.jpg").locator("..")) .toContainText("100%");
    await expect(queue.getByText("c.jpg").locator("..")) .toContainText("100%");
    await expect(queue.getByText("b.jpg").locator("..")) .toContainText("上传失败");
    expect(signCalls).toEqual(new Map([["a.jpg", 1], ["b.jpg", 1], ["c.jpg", 1]]));
    expect(putCalls).toEqual(new Map([["a.jpg", 1], ["b.jpg", 1], ["c.jpg", 1]]));

    await queue.getByText("b.jpg").locator("..").getByRole("button", { name: "重试" }).click();
    await expect(queue.getByText("b.jpg").locator("..")) .toContainText("100%");
    expect(signCalls).toEqual(new Map([["a.jpg", 1], ["b.jpg", 2], ["c.jpg", 1]]));

    await page.goto(`/u/${pausedSlug}#token=staff-token`);
    await expect(page.getByText("当前活动已暂停上传")).toBeVisible();
  } finally {
    await pool.query("DELETE FROM events WHERE slug = ANY($1::text[])", [[slug, pausedSlug]]);
    await pool.end();
  }
});

test("queued files wait for delayed bootstrap before requesting a signed upload", async ({ page }) => {
  if (!databaseUrl) throw new Error("DATABASE_URL is required for the batch-upload E2E test");
  const pool = new Pool({ connectionString: databaseUrl });
  const slug = `ready-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  let releaseBootstrap: (() => void) | undefined;
  const bootstrapHeld = new Promise<void>((resolve) => {
    releaseBootstrap = resolve;
  });
  const fakePath = "ready";
  let signCalls = 0;
  try {
    await pool.query(
      `INSERT INTO events (
        slug, name, description, event_date, location, desktop_cover_key, mobile_cover_key,
        logo_key, theme_color, accepting_uploads, public_downloads
      ) VALUES ($1, $2, '', '2026-08-15', '', '', '', '', '#111827', true, true)`,
      [slug, "等待会话"],
    );
    await page.route("**/api/uploads/bootstrap", async (route) => {
      await bootstrapHeld;
      await route.fulfill({ json: { event: { slug, acceptingUploads: true } } });
    });
    await page.route("**/api/uploads/sign", async (route) => {
      signCalls += 1;
      await route.fulfill({ json: { objectKey: "originals/ready/source", url: `https://fake-oss.test/${fakePath}`, headers: { "Content-Type": "image/jpeg" }, expiresAt: "2099-01-01T00:00:00.000Z", receipt: "receipt" } });
    });
    await page.route("**/api/uploads/complete", async (route) => route.fulfill({ status: 201, json: { photo: {} } }));
    await page.route("https://fake-oss.test/**", async (route) => route.fulfill({ status: 200 }));

    await page.goto(`/u/${slug}#token=staff-token`);
    await page.getByLabel("选择照片").setInputFiles({ name: "queued.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(512) });
    await expect(page.getByLabel("上传队列").getByText("queued.jpg").locator("..")).toContainText("等待上传");
    expect(signCalls).toBe(0);

    releaseBootstrap?.();
    await expect(page.getByLabel("上传队列").getByText("queued.jpg").locator("..")).toContainText("100%");
    expect(signCalls).toBe(1);
  } finally {
    await pool.query("DELETE FROM events WHERE slug = $1", [slug]);
    await pool.end();
  }
});
