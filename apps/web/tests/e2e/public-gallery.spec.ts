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
  restoredPhotoId: string;
  failedPhotoId: string;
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
    await page.addInitScript(() => {
      const nativeSetInterval = window.setInterval.bind(window);
      const nativeCancel = Animation.prototype.cancel;
      Animation.prototype.cancel = function cancelWithViewerMeasurement() {
        const target = (this.effect as KeyframeEffect | null)?.target;
        if (target instanceof HTMLElement && target.matches("[data-viewer-clone]")) {
          const rect = target.getBoundingClientRect();
          target.dataset.cancelledLeft = String(rect.left);
          target.dataset.cancelledTop = String(rect.top);
          target.dataset.cancelledWidth = String(rect.width);
          target.dataset.cancelledHeight = String(rect.height);
        }
        return nativeCancel.call(this);
      };
      window.setInterval = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
        if (timeout === 10_000) {
          (window as typeof window & { __runGalleryPoll?: () => void }).__runGalleryPoll = () => {
            if (typeof handler === "function") handler(...args);
          };
          return nativeSetInterval(handler, 60_000, ...args);
        }
        return nativeSetInterval(handler, timeout, ...args);
      }) as typeof window.setInterval;
    });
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
    await pool.query(
      "UPDATE events SET desktop_cover_key = '', mobile_cover_key = 'covers/mobile-only.jpg' WHERE id = $1",
      [seed.secondEventId],
    );
    await page.reload();
    await expect(page.getByTestId("album-cover").locator("picture img")).toHaveAttribute(
      "src",
      /covers\/mobile-only\.jpg/,
    );
    await pool.query(
      "UPDATE events SET desktop_cover_key = 'covers/album-b-desktop.jpg', mobile_cover_key = 'covers/album-b-mobile.jpg' WHERE id = $1",
      [seed.secondEventId],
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

    await page.setViewportSize({ width: 767, height: 800 });
    await expect(page.locator("[data-gallery-focus-fallback]")).toHaveAttribute("data-gallery-gap", "6");
    await page.setViewportSize({ width: 768, height: 800 });
    await expect(page.locator("[data-gallery-focus-fallback]")).toHaveAttribute("data-gallery-gap", "10");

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

    await page.locator(".photo-wall").evaluate((wall) => window.scrollTo(0, wall.getBoundingClientRect().top + window.scrollY + wall.clientHeight / 2));
    await expect.poll(() => page.locator("[data-gallery-row]").evaluateAll((renderedRows) =>
      renderedRows.filter((row) => {
        const rect = row.getBoundingClientRect();
        return rect.bottom >= 0 && rect.top <= window.innerHeight;
      }).length,
    )).toBeGreaterThan(0);
    const overscan = await page.locator("[data-gallery-row]").evaluateAll((renderedRows) => {
      const indices = renderedRows.map((row) => Number(row.getAttribute("data-row-index")));
      const visible = renderedRows.filter((row) => {
        const rect = row.getBoundingClientRect();
        return rect.bottom >= 0 && rect.top <= window.innerHeight;
      }).map((row) => Number(row.getAttribute("data-row-index")));
      return { indices, visible };
    });
    expect(overscan.visible.length).toBeGreaterThan(0);
    expect(Math.min(...overscan.indices)).toBe(Math.min(...overscan.visible) - 2);
    expect(Math.max(...overscan.indices)).toBe(Math.max(...overscan.visible) + 2);

    await expect(page.locator("[data-gallery-focus-fallback]")).toHaveAttribute(
      "data-loaded-photo-count",
      "79",
    );
    const loadedBeforeBackground = Number(
      await page.locator("[data-gallery-focus-fallback]").getAttribute("data-loaded-photo-count"),
    );
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe("hidden");
    await seedCatchUpPhotos(pool, seed.albumEventId, 1);
    await new Promise((resolve) => setTimeout(resolve, 450));
    await expect(page.locator("[data-gallery-focus-fallback]")).toHaveAttribute(
      "data-loaded-photo-count",
      String(loadedBeforeBackground),
    );
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe("visible");
    await expect.poll(async () => Number(
      await page.locator("[data-gallery-focus-fallback]").getAttribute("data-loaded-photo-count"),
    ), { timeout: 3_000 }).toBeGreaterThanOrEqual(loadedBeforeBackground + 1);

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
    expect(secondPage.photos).toHaveLength(20);
    expect(new Set([...firstPage.photos, ...secondPage.photos].map((photo) => photo.id)).size).toBe(
      80,
    );
    expect((await request.get(
      `/api/public/events/${seed.albumSlug}/photos?cursor=${encodeURIComponent(Buffer.from(JSON.stringify({
        publishedAt: new Date().toISOString(),
        id: "notauuid0-0000-4000-8000-000000000000",
      })).toString("base64url"))}`,
    )).status()).toBe(400);
    expect((await request.get("/api/public/photos/not-a-uuid/image?variant=thumbnail")).status()).toBe(404);

    await pool.query(
      `UPDATE photos
       SET status = 'published', published_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND status = 'hidden'`,
      [seed.restoredPhotoId],
    );
    await page.evaluate(() =>
      (window as typeof window & { __runGalleryPoll?: () => void }).__runGalleryPoll?.(),
    );
    await expect(page.locator("[data-gallery-focus-fallback]")).toHaveAttribute(
      "data-loaded-photo-count",
      "81",
      { timeout: 3_000 },
    );
    const restoredFirst = await request.get(`/api/public/events/${seed.albumSlug}/photos?limit=60`);
    expect(((await restoredFirst.json()) as { photos: Array<{ id: string }> }).photos[0]?.id).toBe(
      seed.restoredPhotoId,
    );

    const knownHeadId = await page.locator("[data-photo-id]").first().getAttribute("data-photo-id");
    if (!knownHeadId) throw new Error("Expected a known publication head");
    const loadedBeforeKnownHead = Number(
      await page.locator("[data-gallery-focus-fallback]").getAttribute("data-loaded-photo-count"),
    );
    await seedCatchUpPhotos(pool, seed.albumEventId, 2);
    await pool.query("UPDATE photos SET status = 'hidden' WHERE id = $1", [knownHeadId]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await pool.query(
      "UPDATE photos SET status = 'published', published_at = CURRENT_TIMESTAMP WHERE id = $1",
      [knownHeadId],
    );
    await page.evaluate(() =>
      (window as typeof window & { __runGalleryPoll?: () => void }).__runGalleryPoll?.(),
    );
    await expect(page.locator("[data-gallery-focus-fallback]")).toHaveAttribute(
      "data-loaded-photo-count",
      String(loadedBeforeKnownHead + 2),
      { timeout: 3_000 },
    );

    const firstThumbnail = page.locator("[data-photo-id]").first();
    const firstId = await firstThumbnail.getAttribute("data-photo-id");
    if (!firstId) throw new Error("Expected a rendered origin photo");
    const originThumbnail = page.locator(`[data-photo-id="${firstId}"]`);
    await firstThumbnail.scrollIntoViewIfNeeded();
    const sourceRect = await firstThumbnail.boundingBox();
    expect(sourceRect).toBeTruthy();
    await firstThumbnail.click();
    const dialog = page.getByRole("dialog", { name: "照片查看器" });
    const clone = page.locator("[data-viewer-clone]");
    const openingBeforeResize = await clone.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        phase: element.getAttribute("data-phase"),
        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        targetWidth: Number(element.getAttribute("data-target-width")),
      };
    });
    expect(openingBeforeResize.phase).toBe("opening");
    await page.setViewportSize({ width: 1040, height: 660 });
    await page.evaluate(() => window.dispatchEvent(new Event("orientationchange")));
    await expect.poll(() => clone.getAttribute("data-target-width")).not.toBe(
      String(openingBeforeResize.targetWidth),
    );
    const openingRetarget = await clone.evaluate((element) => {
      const target = {
        left: Number(element.getAttribute("data-target-left")),
        top: Number(element.getAttribute("data-target-top")),
        width: Number(element.getAttribute("data-target-width")),
        height: Number(element.getAttribute("data-target-height")),
      };
      const effect = element.getAnimations()[0]?.effect as KeyframeEffect | null | undefined;
      const frames = effect?.getKeyframes() ?? [];
      return {
        target,
        inline: {
          left: Number.parseFloat(element.style.left),
          top: Number.parseFloat(element.style.top),
          width: Number.parseFloat(element.style.width),
          height: Number.parseFloat(element.style.height),
        },
        properties: Array.from(new Set(frames.flatMap((frame) =>
          Object.keys(frame).filter((key) => !["offset", "computedOffset", "easing", "composite"].includes(key)),
        ))).sort(),
      };
    });
    expect(openingRetarget.inline).toEqual(openingRetarget.target);
    expect(openingRetarget.properties).toEqual(["opacity", "transform"]);
    await page.evaluate(() => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 900 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 700 });
      window.dispatchEvent(new Event("orientationchange"));
    });
    await expect.poll(() => clone.getAttribute("data-target-width")).not.toBe(
      String(openingRetarget.target.width),
    );
    const orientationRetarget = await clone.evaluate((element) => {
      const effect = element.getAnimations()[0]?.effect as KeyframeEffect | null | undefined;
      const frames = effect?.getKeyframes() ?? [];
      return {
        target: {
          left: Number(element.getAttribute("data-target-left")),
          top: Number(element.getAttribute("data-target-top")),
          width: Number(element.getAttribute("data-target-width")),
          height: Number(element.getAttribute("data-target-height")),
        },
        inline: {
          left: Number.parseFloat(element.style.left),
          top: Number.parseFloat(element.style.top),
          width: Number.parseFloat(element.style.width),
          height: Number.parseFloat(element.style.height),
        },
        properties: Array.from(new Set(frames.flatMap((frame) =>
          Object.keys(frame).filter((key) => !["offset", "computedOffset", "easing", "composite"].includes(key)),
        ))).sort(),
      };
    });
    expect(orientationRetarget.inline).toEqual(orientationRetarget.target);
    expect(orientationRetarget.properties).toEqual(["opacity", "transform"]);
    await expect(dialog).toBeVisible();
    await expect(clone).toHaveAttribute("data-motion", "flip");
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
    const initialInlineRect = await clone.evaluate((element) => ({
      left: Number.parseFloat(element.style.left),
      top: Number.parseFloat(element.style.top),
      width: Number.parseFloat(element.style.width),
      height: Number.parseFloat(element.style.height),
    }));
    expect(initialInlineRect).toEqual(orientationRetarget.target);
    await expect(dialog).toHaveAttribute("data-active-photo-id", firstId ?? "");
    await expect(dialog.locator("[data-viewer-neighbor]").first()).toHaveCSS(
      "filter",
      /brightness\(0\.55\) blur\(2px\)/,
    );

    await expect(clone).toHaveAttribute("data-phase", "open");
    const resizedGeometry = await clone.evaluate((element) => {
      const cloneRect = element.getBoundingClientRect();
      const neighbor = document.querySelector<HTMLElement>("[data-viewer-neighbor]");
      return { clone: { width: cloneRect.width, height: cloneRect.height }, neighbor: neighbor ? { width: Number.parseFloat(neighbor.style.width), height: Number.parseFloat(neighbor.style.height) } : null };
    });
    expect(resizedGeometry.neighbor).toEqual(resizedGeometry.clone);

    const loadedBeforeCatchUp = Number(await page.locator("[data-gallery-focus-fallback]").getAttribute("data-loaded-photo-count"));
    const catchUp = await seedCatchUpPhotos(pool, seed.albumEventId, 66);
    await page.evaluate(() =>
      (window as typeof window & { __runGalleryPoll?: () => void }).__runGalleryPoll?.(),
    );
    await expect(page.locator("[data-gallery-focus-fallback]")).toHaveAttribute(
      "data-loaded-photo-count",
      String(loadedBeforeCatchUp + 66),
      { timeout: 5_000 },
    );
    await expect(dialog).toHaveAttribute("data-active-photo-id", firstId ?? "");
    const catchUpFirst = await request.get(`/api/public/events/${seed.albumSlug}/photos?limit=60`);
    expect(((await catchUpFirst.json()) as { photos: Array<{ id: string }> }).photos[0]?.id).toBe(catchUp.lateId);

    await page.keyboard.press("ArrowRight");
    await expect(dialog).not.toHaveAttribute("data-active-photo-id", firstId ?? "");
    await expect(clone).toHaveAttribute("data-phase", "open");
    expect(await clone.evaluate((element) => element.getAnimations().length)).toBe(0);
    const afterKeyboard = await dialog.getAttribute("data-active-photo-id");
    await dialog.dispatchEvent("pointerdown", { pointerId: 1, clientX: 260, clientY: 200 });
    await dialog.dispatchEvent("pointerup", { pointerId: 1, clientX: 40, clientY: 200 });
    await expect(dialog).not.toHaveAttribute("data-active-photo-id", afterKeyboard ?? "");

    await page.getByRole("button", { name: "关闭照片查看器" }).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "下一张照片" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "关闭照片查看器" })).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(clone).toHaveAttribute("data-phase", "closing");
    await expect(clone).toHaveAttribute("data-target-left", String(measuredSource.left));
    await expect(dialog).toBeHidden({ timeout: 1_000 });
    await expect(originThumbnail).toBeFocused();

    const interruptOrigin = originThumbnail;
    await interruptOrigin.click();
    await page.waitForTimeout(40);
    const interruptedRect = await dialog.evaluate((container) => {
      const rect = container.querySelector<HTMLElement>("[data-viewer-clone]")!.getBoundingClientRect();
      container.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    });
    await expect(clone).toHaveAttribute("data-phase", "closing");
    const closeStart = await clone.evaluate((element) => ({
      left: Number(element.getAttribute("data-close-start-left")),
      top: Number(element.getAttribute("data-close-start-top")),
      width: Number(element.getAttribute("data-close-start-width")),
      height: Number(element.getAttribute("data-close-start-height")),
    }));
    expect(Math.abs(closeStart.left - interruptedRect.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(closeStart.top - interruptedRect.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(closeStart.width - interruptedRect.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(closeStart.height - interruptedRect.height)).toBeLessThanOrEqual(1);
    await expect(dialog).toBeHidden();

    const replacementId = await page.locator("[data-photo-id]").evaluateAll(
      (elements, excludedId) => elements.map((element) => element.getAttribute("data-photo-id")).find((id) => id && id !== excludedId) ?? null,
      firstId,
    );
    if (!replacementId) throw new Error("Expected a second rendered photo for focus supersession");
    const replacementOrigin = page.locator(`[data-photo-id="${replacementId}"]`);
    await interruptOrigin.click();
    await expect(clone).toHaveAttribute("data-phase", "open");
    await page.route(
      `**/api/public/photos/${firstId}/image?variant=thumbnail`,
      async (route) => {
        if (route.request().method() !== "HEAD") return route.continue();
        await new Promise((resolve) => setTimeout(resolve, 700));
        return route.continue();
      },
      { times: 1 },
    );
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await replacementOrigin.click();
    await expect(dialog).toHaveAttribute("data-active-photo-id", replacementId);
    await page.waitForTimeout(900);
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await interruptOrigin.click();
    await expect(clone).toHaveAttribute("data-phase", "open");
    await pool.query("UPDATE photos SET status = 'hidden' WHERE id = $1", [firstId]);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.locator("[data-gallery-focus-fallback]")).toBeFocused();

    const hiddenImage = await request.get(
      `/api/public/photos/${seed.hiddenPhotoId}/image?variant=thumbnail`,
      { maxRedirects: 0 },
    );
    expect(hiddenImage.status()).toBe(404);
    const failedImage = await request.get(
      `/api/public/photos/${seed.failedPhotoId}/image?variant=thumbnail`,
      { maxRedirects: 0 },
    );
    expect(failedImage.status()).toBe(404);
    const missingImage = await request.get(
      `/api/public/photos/${randomUUID()}/image?variant=thumbnail`,
      { maxRedirects: 0 },
    );
    expect(missingImage.status()).toBe(404);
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
    const reducedOpening = await clone.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const target = {
        left: Number(element.getAttribute("data-target-left")),
        top: Number(element.getAttribute("data-target-top")),
        width: Number(element.getAttribute("data-target-width")),
        height: Number(element.getAttribute("data-target-height")),
      };
      const effect = element.getAnimations()[0]?.effect as KeyframeEffect | null | undefined;
      const frames = effect?.getKeyframes() ?? [];
      const properties = Array.from(
        new Set(
          frames.flatMap((frame) =>
            Object.keys(frame).filter(
              (key) => !["offset", "computedOffset", "easing", "composite"].includes(key),
            ),
          ),
        ),
      );
      const neighbor = document.querySelector<HTMLElement>("[data-viewer-neighbor]");
      return {
        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        target,
        properties,
        opacities: frames.map((frame) => Number(frame.opacity)),
        neighborTransform: neighbor ? getComputedStyle(neighbor).transform : null,
      };
    });
    expectRectsClose(reducedOpening.rect, reducedOpening.target, 0.05);
    expect(reducedOpening.properties).toEqual(["opacity"]);
    expect(reducedOpening.opacities).toEqual([0, 1]);
    expect(reducedOpening.neighborTransform).toBe("none");
    await page.keyboard.press("Escape");
    await expect(clone).toHaveAttribute("data-phase", "closing");
    const reducedClosing = await clone.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const effect = element.getAnimations()[0]?.effect as KeyframeEffect | null | undefined;
      const frames = effect?.getKeyframes() ?? [];
      return {
        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        opacities: frames.map((frame) => Number(frame.opacity)),
        properties: Array.from(new Set(frames.flatMap((frame) =>
          Object.keys(frame).filter((key) => !["offset", "computedOffset", "easing", "composite"].includes(key)),
        ))),
      };
    });
    expectRectsClose(reducedClosing.rect, reducedOpening.target, 0.05);
    expect(reducedClosing.properties).toEqual(["opacity"]);
    expect(reducedClosing.opacities).toEqual([1, 0]);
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
  await page.route("**/api/public/photos/*/image?*", (route) => {
    if (route.request().method() === "HEAD") return route.continue();
    return route.fulfill({ status: 200, contentType: "image/svg+xml", body: svg });
  });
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
      width, height, thumbnail_key, display_key, status, created_at, published_at
    )
    SELECT $1::uuid, 'originals/' || $1::text || '/' || gen_random_uuid() || '/source',
      'photo-' || sequence || '.jpg', 'image/jpeg', 100000,
      CASE sequence % 5 WHEN 0 THEN 800 WHEN 1 THEN 1600 WHEN 2 THEN 1000 WHEN 3 THEN 1800 ELSE 900 END,
      CASE sequence % 5 WHEN 0 THEN 1200 WHEN 1 THEN 900 WHEN 2 THEN 1000 WHEN 3 THEN 1200 ELSE 1600 END,
      'derived/' || $1::text || '/attempt-' || sequence || '-' || gen_random_uuid() || '/thumb.jpg',
      'derived/' || $1::text || '/attempt-' || sequence || '-' || gen_random_uuid() || '/display.jpg',
      'published', CURRENT_TIMESTAMP - (sequence || ' seconds')::interval,
      CURRENT_TIMESTAMP - (sequence || ' seconds')::interval
    FROM generate_series(1, 79) AS sequence
    RETURNING id`,
    [albumEventId],
  );
  const secondPhoto = await pool.query<{ id: string }>(
    `INSERT INTO photos (
      event_id, original_key, original_name, original_content_type, original_size_bytes,
      width, height, thumbnail_key, display_key, status, published_at
    ) VALUES ($1, $2, 'winter.jpg', 'image/jpeg', 100000, 1600, 1000, $3, $4, 'published', CURRENT_TIMESTAMP)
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
      width, height, thumbnail_key, display_key, status, published_at
    ) VALUES ($1, $2, 'hidden.jpg', 'image/jpeg', 100000, 1200, 800, $3, $4, 'hidden', CURRENT_TIMESTAMP)
    RETURNING id`,
    [
      albumEventId,
      `originals/${albumEventId}/${randomUUID()}/source`,
      `derived/${albumEventId}/attempt-hidden-${randomUUID()}/thumb.jpg`,
      `derived/${albumEventId}/attempt-hidden-${randomUUID()}/display.jpg`,
    ],
  );
  const restored = await pool.query<{ id: string }>(
    `INSERT INTO photos (
      event_id, original_key, original_name, original_content_type, original_size_bytes,
      width, height, thumbnail_key, display_key, status, created_at, published_at
    ) VALUES ($1, $2, 'restored.jpg', 'image/jpeg', 100000, 1400, 900, $3, $4,
      'hidden', CURRENT_TIMESTAMP - INTERVAL '10 years', '2020-01-01T00:00:00Z')
    RETURNING id`,
    [
      albumEventId,
      `originals/${albumEventId}/${randomUUID()}/source`,
      `derived/${albumEventId}/attempt-restored-${randomUUID()}/thumb.jpg`,
      `derived/${albumEventId}/attempt-restored-${randomUUID()}/display.jpg`,
    ],
  );
  const failed = await pool.query<{ id: string }>(
    `INSERT INTO photos (
      event_id, original_key, original_name, original_content_type, original_size_bytes,
      width, height, status, safe_error
    ) VALUES ($1, $2, 'failed.jpg', 'image/jpeg', 100000, 1200, 800, 'failed', '图片处理失败')
    RETURNING id`,
    [albumEventId, `originals/${albumEventId}/${randomUUID()}/source`],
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
    restoredPhotoId: restored.rows[0]?.id ?? "",
    failedPhotoId: failed.rows[0]?.id ?? "",
    storageBefore,
  };
}

async function seedCatchUpPhotos(pool: Pool, eventId: string, count: number): Promise<{ lateId: string }> {
  const ordinaryCount = count - 1;
  await pool.query(
    `INSERT INTO photos (
      event_id, original_key, original_name, original_content_type, original_size_bytes,
      width, height, thumbnail_key, display_key, status, created_at, published_at
    )
    SELECT $1::uuid, 'originals/' || $1::text || '/catchup-' || sequence || '-' || gen_random_uuid(),
      'catchup-' || sequence || '.jpg', 'image/jpeg', 100000, 1600, 1000,
      'derived/' || $1::text || '/catchup-' || sequence || '/thumb.jpg',
      'derived/' || $1::text || '/catchup-' || sequence || '/display.jpg',
      'published', CURRENT_TIMESTAMP - INTERVAL '1 day',
      CURRENT_TIMESTAMP - (($2::integer - sequence + 1) * INTERVAL '1 millisecond')
    FROM generate_series(1, $2::integer) AS sequence`,
    [eventId, ordinaryCount],
  );
  const late = await pool.query<{ id: string }>(
    `INSERT INTO photos (
      event_id, original_key, original_name, original_content_type, original_size_bytes,
      width, height, thumbnail_key, display_key, status, created_at, published_at
    ) VALUES ($1, $2, 'late-old-upload.jpg', 'image/jpeg', 100000, 900, 1600, $3, $4,
      'published', CURRENT_TIMESTAMP - INTERVAL '10 years', CURRENT_TIMESTAMP)
    RETURNING id`,
    [
      eventId,
      `originals/${eventId}/late-${randomUUID()}`,
      `derived/${eventId}/late-${randomUUID()}/thumb.jpg`,
      `derived/${eventId}/late-${randomUUID()}/display.jpg`,
    ],
  );
  return { lateId: late.rows[0]!.id };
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

function expectRectsClose(
  actual: { left: number; top: number; width: number; height: number },
  expected: { left: number; top: number; width: number; height: number },
  tolerance: number,
): void {
  expect(Math.abs(actual.left - expected.left)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.top - expected.top)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.width - expected.width)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.height - expected.height)).toBeLessThanOrEqual(tolerance);
}
