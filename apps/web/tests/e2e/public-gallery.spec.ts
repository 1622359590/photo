import { createCipheriv, randomBytes, randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";

const databaseUrl = process.env.DATABASE_URL;
const fakeMasterKey = Buffer.alloc(32, 7);
const fakeMasterKeyBase64 = fakeMasterKey.toString("base64");

type Seed = {
  albumSlug: string;
  secondSlug: string;
  albumEventId: string;
  secondEventId: string;
  publishedIds: string[];
  secondPhotoId: string;
  hiddenPhotoId: string;
  storageBefore: Record<string, unknown> | undefined;
};

test("public album uses gap-free rows, cursor paging, and physical viewer motion", async ({
  page,
  request,
}) => {
  if (!databaseUrl) throw new Error("DATABASE_URL is required for the public-gallery E2E test");
  const pool = new Pool({ connectionString: databaseUrl });
  const seed = await seedGallery(pool);

  try {
    await interceptFakeAssets(page);

    const anonymousResponse = await page.goto(`/a/${seed.albumSlug}`);
    expect(anonymousResponse?.status()).toBe(200);
    expect(anonymousResponse?.headers()["content-security-policy"]).toContain(
      "img-src 'self' data: blob: https:",
    );
    await expect(page).not.toHaveURL(/\/admin\/login/);
    const cover = page.getByTestId("album-cover");
    await expect(cover).toHaveAttribute("data-desktop-cover-key", "covers/album-a-desktop.jpg");
    await expect(cover).toHaveAttribute("data-mobile-cover-key", "covers/album-a-mobile.jpg");
    await expect(page.getByRole("heading", { name: "夏日影集" })).toBeVisible();
    await expect(page.getByText("2026年8月15日 · 上海西岸 · 79 张照片")).toBeVisible();
    await expect(page.getByText("这是一场属于所有人的夏日庆典。" )).toBeVisible();

    await page.goto(`/a/${seed.secondSlug}`);
    await expect(page.getByTestId("album-cover")).toHaveAttribute(
      "data-desktop-cover-key",
      "covers/album-b-desktop.jpg",
    );
    await pool.query("UPDATE storage_settings SET public_domain = NULL WHERE singleton = true");
    await page.reload();
    await expect(page.getByTestId("album-cover").locator("picture img")).toHaveAttribute(
      "src",
      /team-photo\.oss\.invalid\/covers\/album-b-desktop\.jpg/,
    );
    await pool.query(
      "UPDATE storage_settings SET public_domain = 'https://assets.invalid' WHERE singleton = true",
    );
    await page.goto(`/a/${seed.albumSlug}`);

    await expect(page.locator("[data-gallery-row][data-complete='true']").first()).toBeVisible();
    await expect
      .poll(() =>
        page
          .locator("[data-photo-id] img")
          .first()
          .evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBeGreaterThan(0);
    const rowErrors = await page
      .locator("[data-gallery-row][data-complete='true']")
      .evaluateAll((rows) =>
        rows.map((row) => {
          const rowRect = row.getBoundingClientRect();
          const photos = Array.from(row.querySelectorAll<HTMLElement>("[data-photo-id]"));
          const occupied = photos.reduce(
            (sum, photo) => sum + photo.getBoundingClientRect().width,
            0,
          );
          const gap = Number.parseFloat(getComputedStyle(row).columnGap || "0");
          return Math.abs(occupied + gap * (photos.length - 1) - rowRect.width);
        }),
      );
    expect(rowErrors.length).toBeGreaterThan(0);
    expect(rowErrors.every((error) => error <= 1)).toBe(true);

    const firstPageResponse = await request.get(
      `/api/public/events/${seed.albumSlug}/photos?limit=100`,
    );
    expect(firstPageResponse.status()).toBe(200);
    const firstPage = (await firstPageResponse.json()) as {
      photos: Array<{ id: string }>;
      nextCursor: string | null;
    };
    expect(firstPage.photos).toHaveLength(60);
    expect(firstPage.nextCursor).toBeTruthy();
    const secondPageResponse = await request.get(
      `/api/public/events/${seed.albumSlug}/photos?limit=60&cursor=${encodeURIComponent(firstPage.nextCursor ?? "")}`,
    );
    const secondPage = (await secondPageResponse.json()) as {
      photos: Array<{ id: string }>;
      nextCursor: string | null;
    };
    expect(secondPage.photos).toHaveLength(19);
    expect(new Set([...firstPage.photos, ...secondPage.photos].map((photo) => photo.id)).size).toBe(
      79,
    );

    const firstThumbnail = page.locator("[data-photo-id]").first();
    const firstId = await firstThumbnail.getAttribute("data-photo-id");
    await firstThumbnail.scrollIntoViewIfNeeded();
    const sourceRect = await firstThumbnail.boundingBox();
    expect(sourceRect).toBeTruthy();
    await firstThumbnail.click();
    const dialog = page.getByRole("dialog", { name: "照片查看器" });
    const clone = page.locator("[data-viewer-clone]");
    await expect(dialog).toBeVisible();
    await expect(clone).toHaveAttribute("data-motion", "rect");
    await expect(clone).toHaveAttribute("data-duration", "360");
    const measuredSource = await clone.evaluate((element) => ({
      left: Number(element.getAttribute("data-source-left")),
      top: Number(element.getAttribute("data-source-top")),
      width: Number(element.getAttribute("data-source-width")),
      height: Number(element.getAttribute("data-source-height")),
    }));
    expect(Math.abs(measuredSource.left - (sourceRect?.x ?? 0))).toBeLessThanOrEqual(1);
    expect(Math.abs(measuredSource.top - (sourceRect?.y ?? 0))).toBeLessThanOrEqual(1);
    expect(Math.abs(measuredSource.width - (sourceRect?.width ?? 0))).toBeLessThanOrEqual(1);
    expect(Math.abs(measuredSource.height - (sourceRect?.height ?? 0))).toBeLessThanOrEqual(1);
    await expect(dialog).toHaveAttribute("data-active-photo-id", firstId ?? "");
    await expect(dialog.locator("[data-viewer-neighbor]").first()).toHaveCSS(
      "filter",
      /brightness\(0\.55\) blur\(2px\)/,
    );

    await page.keyboard.press("ArrowRight");
    await expect(dialog).not.toHaveAttribute("data-active-photo-id", firstId ?? "");
    const afterKeyboard = await dialog.getAttribute("data-active-photo-id");
    await dialog.dispatchEvent("pointerdown", { pointerId: 1, clientX: 260, clientY: 200 });
    await dialog.dispatchEvent("pointerup", { pointerId: 1, clientX: 40, clientY: 200 });
    await expect(dialog).not.toHaveAttribute("data-active-photo-id", afterKeyboard ?? "");

    await page.keyboard.press("Escape");
    await expect(clone).toHaveAttribute("data-phase", "closing");
    await expect(clone).toHaveAttribute("data-target-left", String(measuredSource.left));
    await expect(dialog).toBeHidden({ timeout: 1_000 });
    await expect(firstThumbnail).toBeFocused();

    const hiddenImage = await request.get(
      `/api/public/photos/${seed.hiddenPhotoId}/image?variant=thumbnail`,
      { maxRedirects: 0 },
    );
    expect(hiddenImage.status()).toBe(404);
    const disabledDownload = await request.get(
      `/api/public/photos/${seed.publishedIds[0]}/download`,
      { maxRedirects: 0 },
    );
    expect(disabledDownload.status()).toBe(404);

    const inlineImage = await request.get(
      `/api/public/photos/${seed.secondPhotoId}/image?variant=display`,
      { maxRedirects: 0 },
    );
    const attachment = await request.get(`/api/public/photos/${seed.secondPhotoId}/download`, {
      maxRedirects: 0,
    });
    expect(inlineImage.status()).toBe(307);
    expect(attachment.status()).toBe(307);
    expect(attachment.headers()["content-disposition"]).toContain("attachment");
    expect(decodeURIComponent(attachment.headers().location ?? "")).toContain(
      "response-content-disposition=attachment",
    );
    const inlineExpiry = expiryFromSignedUrl(inlineImage.headers().location);
    const attachmentExpiry = expiryFromSignedUrl(attachment.headers().location);
    expect(inlineExpiry - Math.floor(Date.now() / 1_000)).toBeGreaterThanOrEqual(590);
    expect(attachmentExpiry - Math.floor(Date.now() / 1_000)).toBeLessThanOrEqual(125);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await firstThumbnail.click();
    await expect(clone).toHaveAttribute("data-motion", "opacity");
    await expect(clone).toHaveAttribute("data-duration", "120");
    const animatedProperties = await clone.evaluate((element) => {
      const effect = element.getAnimations()[0]?.effect as KeyframeEffect | null | undefined;
      const frames = effect?.getKeyframes() ?? [];
      return Array.from(
        new Set(
          frames.flatMap((frame) =>
            Object.keys(frame).filter(
              (key) => !["offset", "computedOffset", "easing", "composite"].includes(key),
            ),
          ),
        ),
      );
    });
    expect(animatedProperties).toEqual(["opacity"]);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  } finally {
    await cleanupGallery(pool, seed);
    await pool.end();
  }
});

async function interceptFakeAssets(page: Page): Promise<void> {
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><rect width="100%" height="100%" fill="#9b6b52"/></svg>',
  );
  await page.route("https://assets.invalid/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/svg+xml", body: svg }),
  );
  await page.route("**/api/public/photos/*/image?*", (route) =>
    route.fulfill({ status: 200, contentType: "image/svg+xml", body: svg }),
  );
  await page.route("https://team-photo.oss.invalid/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/svg+xml", body: svg }),
  );
}

async function seedGallery(pool: Pool): Promise<Seed> {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const albumSlug = `album-${suffix}`;
  const secondSlug = `album-b-${suffix}`;
  const storageBefore = (await pool.query("SELECT * FROM storage_settings WHERE singleton = true"))
    .rows[0] as Record<string, unknown> | undefined;
  const eventRows = await pool.query<{ id: string; slug: string }>(
    `INSERT INTO events (
      slug, name, description, event_date, location, desktop_cover_key, mobile_cover_key,
      logo_key, theme_color, accepting_uploads, public_downloads
    ) VALUES
      ($1, '夏日影集', '这是一场属于所有人的夏日庆典。', '2026-08-15', '上海西岸',
       'covers/album-a-desktop.jpg', 'covers/album-a-mobile.jpg', 'logos/album-a.svg',
       '#9b6b52', true, false),
      ($2, '冬日影集', '另一场活动。', '2026-08-16', '北京',
       'covers/album-b-desktop.jpg', 'covers/album-b-mobile.jpg', 'logos/album-b.svg',
       '#315a65', true, true)
    RETURNING id, slug`,
    [albumSlug, secondSlug],
  );
  const albumEventId = eventRows.rows.find((row) => row.slug === albumSlug)?.id;
  const secondEventId = eventRows.rows.find((row) => row.slug === secondSlug)?.id;
  if (!albumEventId || !secondEventId) throw new Error("Could not seed public gallery events");

  const published = await pool.query<{ id: string }>(
    `INSERT INTO photos (
      event_id, original_key, original_name, original_content_type, original_size_bytes,
      width, height, thumbnail_key, display_key, status, created_at
    )
    SELECT $1::uuid, 'originals/' || $1::text || '/' || gen_random_uuid() || '/source',
      'photo-' || sequence || '.jpg', 'image/jpeg', 100000,
      CASE sequence % 5 WHEN 0 THEN 800 WHEN 1 THEN 1600 WHEN 2 THEN 1000 WHEN 3 THEN 1800 ELSE 900 END,
      CASE sequence % 5 WHEN 0 THEN 1200 WHEN 1 THEN 900 WHEN 2 THEN 1000 WHEN 3 THEN 1200 ELSE 1600 END,
      'derived/' || $1::text || '/attempt-' || sequence || '-' || gen_random_uuid() || '/thumb.jpg',
      'derived/' || $1::text || '/attempt-' || sequence || '-' || gen_random_uuid() || '/display.jpg',
      'published', CURRENT_TIMESTAMP - (sequence || ' seconds')::interval
    FROM generate_series(1, 79) AS sequence
    RETURNING id`,
    [albumEventId],
  );
  const secondPhoto = await pool.query<{ id: string }>(
    `INSERT INTO photos (
      event_id, original_key, original_name, original_content_type, original_size_bytes,
      width, height, thumbnail_key, display_key, status
    ) VALUES ($1, $2, 'winter.jpg', 'image/jpeg', 100000, 1600, 1000, $3, $4, 'published')
    RETURNING id`,
    [
      secondEventId,
      `originals/${secondEventId}/${randomUUID()}/source`,
      `derived/${secondEventId}/attempt-1-${randomUUID()}/thumb.jpg`,
      `derived/${secondEventId}/attempt-1-${randomUUID()}/display.jpg`,
    ],
  );
  const hidden = await pool.query<{ id: string }>(
    `INSERT INTO photos (
      event_id, original_key, original_name, original_content_type, original_size_bytes,
      width, height, thumbnail_key, display_key, status
    ) VALUES ($1, $2, 'hidden.jpg', 'image/jpeg', 100000, 1200, 800, $3, $4, 'hidden')
    RETURNING id`,
    [
      albumEventId,
      `originals/${albumEventId}/${randomUUID()}/source`,
      `derived/${albumEventId}/attempt-hidden-${randomUUID()}/thumb.jpg`,
      `derived/${albumEventId}/attempt-hidden-${randomUUID()}/display.jpg`,
    ],
  );

  const settingsId = randomUUID();
  const encrypted = encryptFakeSecret("fake-secret", settingsId);
  await pool.query(
    `INSERT INTO storage_settings (
      id, singleton, region, endpoint, bucket, public_domain, access_key_id,
      secret_nonce, secret_ciphertext, secret_auth_tag, max_file_bytes
    ) VALUES ($1, true, 'oss-test', 'https://oss.invalid', 'team-photo',
      'https://assets.invalid', 'fake-access-key', $2, $3, $4, 500000000)
    ON CONFLICT (singleton) DO UPDATE SET
      id = EXCLUDED.id, region = EXCLUDED.region, endpoint = EXCLUDED.endpoint,
      bucket = EXCLUDED.bucket, public_domain = EXCLUDED.public_domain,
      access_key_id = EXCLUDED.access_key_id, secret_nonce = EXCLUDED.secret_nonce,
      secret_ciphertext = EXCLUDED.secret_ciphertext, secret_auth_tag = EXCLUDED.secret_auth_tag,
      max_file_bytes = EXCLUDED.max_file_bytes`,
    [settingsId, encrypted.nonce, encrypted.ciphertext, encrypted.authTag],
  );

  process.env.OSS_MASTER_KEY_B64 ??= fakeMasterKeyBase64;
  return {
    albumSlug,
    secondSlug,
    albumEventId,
    secondEventId,
    publishedIds: published.rows.map((row) => row.id),
    secondPhotoId: secondPhoto.rows[0]?.id ?? "",
    hiddenPhotoId: hidden.rows[0]?.id ?? "",
    storageBefore,
  };
}

async function cleanupGallery(pool: Pool, seed: Seed): Promise<void> {
  await pool.query("DELETE FROM events WHERE id = ANY($1::uuid[])", [
    [seed.albumEventId, seed.secondEventId],
  ]);
  if (seed.storageBefore) {
    const value = seed.storageBefore;
    await pool.query(
      `UPDATE storage_settings SET id = $1, region = $2, endpoint = $3, bucket = $4,
        public_domain = $5, access_key_id = $6, secret_nonce = $7, secret_ciphertext = $8,
        secret_auth_tag = $9, max_file_bytes = $10, created_at = $11, updated_at = $12
       WHERE singleton = true`,
      [
        value.id,
        value.region,
        value.endpoint,
        value.bucket,
        value.public_domain,
        value.access_key_id,
        value.secret_nonce,
        value.secret_ciphertext,
        value.secret_auth_tag,
        value.max_file_bytes,
        value.created_at,
        value.updated_at,
      ],
    );
  } else {
    await pool.query("DELETE FROM storage_settings WHERE singleton = true");
  }
}

function encryptFakeSecret(secret: string, settingsId: string): {
  nonce: Buffer;
  ciphertext: Buffer;
  authTag: Buffer;
} {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", fakeMasterKey, nonce);
  cipher.setAAD(Buffer.from(settingsId, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return { nonce, ciphertext, authTag: cipher.getAuthTag() };
}

function expiryFromSignedUrl(location: string | undefined): number {
  if (!location) throw new Error("Signed redirect did not include a location");
  const url = new URL(location);
  const value = url.searchParams.get("Expires") ?? url.searchParams.get("expires");
  if (!value) throw new Error(`Signed URL did not include an expiry: ${location}`);
  return Number(value);
}
