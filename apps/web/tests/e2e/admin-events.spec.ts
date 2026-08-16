import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import argon2 from "argon2";

const databaseUrl = process.env.DATABASE_URL;

test("unauthenticated administrators are redirected to login", async ({ page }) => {
  await page.goto("/admin/events");
  await expect(page).toHaveURL(/\/admin\/login$/);
});

test("administrator creates and sees events with distinct cover metadata", async ({ page }) => {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required for the administrator E2E test");
  }

  const pool = new Pool({ connectionString: databaseUrl });
  const username = `admin-${randomUUID()}`;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const slugs = [`summer-${suffix}`, `winter-${suffix}`] as const;
  try {
    await pool.query("INSERT INTO admins (username, password_hash) VALUES ($1, $2)", [
      username,
      await argon2.hash("correct horse battery staple", { type: argon2.argon2id }),
    ]);

    await page.goto("/admin/login");
    await page.getByLabel("用户名").fill(username);
    await page.getByLabel("密码").fill("correct horse battery staple");
    await page.getByRole("button", { name: "登录" }).click();
    await expect(page).toHaveURL(/\/admin\/events$/);

    for (const event of [
      {
        name: "夏季发布会",
        slug: slugs[0],
        cover: "events/summer/cover.jpg",
        mobileCover: "events/summer/cover-mobile.jpg",
        logo: "events/summer/logo.svg",
      },
      {
        name: "冬季年会",
        slug: slugs[1],
        cover: "events/winter/cover.jpg",
        mobileCover: "events/winter/cover-mobile.jpg",
        logo: "events/winter/logo.svg",
      },
    ]) {
      await page.getByRole("link", { name: "创建活动" }).click();
      await page.getByLabel("活动名称").fill(event.name);
      await page.getByLabel("活动 Slug").fill(event.slug);
      await page.getByLabel("活动日期").fill("2026-08-15");
      await page.getByLabel("地点").fill("上海");
      await page.getByLabel("桌面封面 Key").fill(event.cover);
      await page.getByLabel("移动端封面 Key").fill(event.mobileCover);
      await page.getByLabel("Logo Key").fill(event.logo);
      await page.getByRole("button", { name: "保存活动" }).click();
      await expect(page).toHaveURL(/\/admin\/events$/);
    }

    await expect(page.getByText("夏季发布会")).toBeVisible();
    await expect(page.getByText("冬季年会")).toBeVisible();
    await expect(page.getByText("events/summer/cover.jpg")).toBeVisible();
    await expect(page.getByText("events/winter/cover.jpg")).toBeVisible();
  } finally {
    await pool.query("DELETE FROM events WHERE slug = ANY($1::text[])", [slugs]);
    await pool.query("DELETE FROM admins WHERE username = $1", [username]);
    await pool.end();
  }
});

test("event APIs return field errors for invalid dates and duplicate slugs", async ({ page }) => {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required for the administrator E2E test");
  }

  const pool = new Pool({ connectionString: databaseUrl });
  const username = `admin-${randomUUID()}`;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const slugs = [`primary-${suffix}`, `secondary-${suffix}`] as const;
  try {
    await pool.query("INSERT INTO admins (username, password_hash) VALUES ($1, $2)", [
      username,
      await argon2.hash("correct horse battery staple", { type: argon2.argon2id }),
    ]);

    await page.goto("/admin/login");
    await page.getByLabel("用户名").fill(username);
    await page.getByLabel("密码").fill("correct horse battery staple");
    await page.getByRole("button", { name: "登录" }).click();
    await expect(page).toHaveURL(/\/admin\/events$/);

    const api = page.context().request;
    const malformedEvent = await api.delete("/api/admin/events/not-a-uuid");
    expect(malformedEvent.status()).toBe(404);
    const malformedUploadLink = await api.get("/api/admin/events/not-a-uuid/upload-link");
    expect(malformedUploadLink.status()).toBe(404);
    const event = {
      slug: slugs[0],
      name: "接口校验活动",
      description: "",
      eventDate: "2026-08-15",
      location: "上海",
      desktopCoverKey: "events/api/desktop.jpg",
      mobileCoverKey: "events/api/mobile.jpg",
      logoKey: "events/api/logo.svg",
      themeColor: "#111827",
      acceptingUploads: true,
      publicDownloads: true,
    };

    const invalidDate = await api.post("/api/admin/events", {
      data: { ...event, eventDate: "2026-02-31" },
    });
    expect(invalidDate.status()).toBe(400);
    expect(await invalidDate.json()).toMatchObject({
      fieldErrors: { eventDate: expect.any(Array) },
    });

    const first = await api.post("/api/admin/events", { data: event });
    expect(first.status()).toBe(201);
    const firstEvent = (await first.json()) as { event: { id: string } };

    const duplicateCreate = await api.post("/api/admin/events", { data: event });
    expect(duplicateCreate.status()).toBe(409);
    expect(await duplicateCreate.json()).toMatchObject({
      fieldErrors: { slug: expect.any(Array) },
    });

    const second = await api.post("/api/admin/events", {
      data: { ...event, slug: slugs[1], name: "第二个接口校验活动" },
    });
    expect(second.status()).toBe(201);

    const duplicateUpdate = await api.patch(`/api/admin/events/${firstEvent.event.id}`, {
      data: { ...event, slug: slugs[1] },
    });
    expect(duplicateUpdate.status()).toBe(409);
    expect(await duplicateUpdate.json()).toMatchObject({
      fieldErrors: { slug: expect.any(Array) },
    });
  } finally {
    await pool.query("DELETE FROM events WHERE slug = ANY($1::text[])", [slugs]);
    await pool.query("DELETE FROM admins WHERE username = $1", [username]);
    await pool.end();
  }
});

test("administrator confirms QR rotation after reload and confirms event deletion", async ({ page }) => {
  if (!databaseUrl) throw new Error("DATABASE_URL is required for the administrator E2E test");
  const pool = new Pool({ connectionString: databaseUrl });
  const username = `admin-${randomUUID()}`;
  const slug = `lifecycle-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  try {
    await pool.query("INSERT INTO admins (username, password_hash) VALUES ($1, $2)", [
      username,
      await argon2.hash("correct horse battery staple", { type: argon2.argon2id }),
    ]);
    const event = await pool.query<{ id: string }>(
      `INSERT INTO events (slug, name, event_date)
       VALUES ($1, '生命周期活动', '2026-08-15') RETURNING id`,
      [slug],
    );
    const eventId = event.rows[0]!.id;

    await page.goto("/admin/login");
    await page.getByLabel("用户名").fill(username);
    await page.getByLabel("密码").fill("correct horse battery staple");
    await page.getByRole("button", { name: "登录" }).click();
    await page.goto(`/admin/events/${eventId}`);

    await page.getByRole("button", { name: "生成二维码" }).click();
    await expect(page.getByRole("heading", { name: "工作人员上传二维码" })).toBeVisible();
    await page.reload();
    await expect(page.getByText("原始上传链接只在生成或旋转时显示一次")).toBeVisible();
    const rotateButton = page.getByRole("button", { name: "旋转上传二维码" });
    page.once("dialog", async (dialog) => {
      expect(dialog.message()).toContain("旧二维码失效");
      await dialog.dismiss();
    });
    await rotateButton.click();
    await expect(page.getByRole("heading", { name: "工作人员上传二维码" })).toHaveCount(0);
    page.once("dialog", (dialog) => dialog.accept());
    await rotateButton.click();
    await expect(page.getByRole("heading", { name: "工作人员上传二维码" })).toBeVisible();

    const deleteButton = page.getByRole("button", { name: "删除活动" });
    page.once("dialog", (dialog) => dialog.dismiss());
    await deleteButton.click();
    expect((await pool.query("SELECT count(*)::text AS count FROM events WHERE id = $1", [eventId])).rows[0].count).toBe("1");
    page.once("dialog", (dialog) => dialog.accept());
    await deleteButton.click();
    await expect(page).toHaveURL(/\/admin\/events$/);
    expect((await pool.query("SELECT count(*)::text AS count FROM events WHERE id = $1", [eventId])).rows[0].count).toBe("0");
  } finally {
    await pool.query("DELETE FROM events WHERE slug = $1", [slug]);
    await pool.query("DELETE FROM admins WHERE username = $1", [username]);
    await pool.end();
  }
});
