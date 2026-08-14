# Public Gallery and Live Viewing Implementation Plan

> Superseded for MVP execution by `2026-08-14-team-photo-album-mvp.md`; retained as a future hardening reference.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the anonymous public event gallery with stable photo pagination, visibility-checked short OSS URLs, JSON/SSE live changes, gap-free justified rows, bounded row virtualization, and the accessible C “depth lens” viewer.

**Architecture:** This plan consumes the event/auth/storage foundation and the upload pipeline's published-photo transaction; PostgreSQL remains the source of truth for both public visibility and the monotonic event change log. Next.js server routes expose small public projections, while a process-local event hub multiplexes one PostgreSQL notification listener and one safety poll per active event to SSE clients. The browser lays out server-supplied dimensions into deterministic rows, virtualizes whole rows, reconciles sequenced upserts/tombstones, and renders the viewer in a fixed overlay so animation never changes document layout.

**Tech Stack:** Node.js >=22.12.0 <23, pnpm 10.15.1, TypeScript 5.9, Next.js 16.3 App Router, React 19.2, PostgreSQL with `pg` and Drizzle ORM, Aliyun OSS Node SDK, qrcode 1.5.4, Vitest 3.2.4, React Testing Library, Playwright 1.55, CSS Modules, Web Streams/SSE, Node 22 Fetch/ReadableStream, k6 for request/response API load only, Chrome DevTools Protocol.

## Global Constraints

- Use Node.js `>=22.12.0 <23`, pnpm 10.15.1, TypeScript 5.9, Vitest 3.2.4, and Playwright 1.55; do not introduce a second workspace toolchain version.
- Complete `docs/superpowers/plans/2026-08-12-team-photo-live-foundation.md` and `docs/superpowers/plans/2026-08-12-team-photo-live-upload-pipeline.md` first; this plan consumes their event, photo, variant, storage-version, and event-change contracts.
- Public pages require no login. `draft` and unknown events return `404`; `live`, `ended`, and `archived` events are viewable, but only `live` and `ended` expose live-change endpoints.
- Public photo reads return only `published` photos and use stable order `published_at DESC, id DESC`; never use offset pagination.
- Search supports exact/prefix photo-number matching and case-insensitive containment of the normalized original basename, but no public response may reveal that basename or original filename.
- `searchEnabled`, `autoplayEnabled`, `shareEnabled`, and `publicDownloadEnabled` control rendered controls. A query while search is disabled and every public-download request while public download is disabled return `404`.
- Thumbnail and display URLs expire after 300 seconds; public download URLs expire after 120 seconds. Re-check event/photo visibility and the currently referenced winning variant immediately before every signature.
- Refresh thumbnail signatures only for the currently mounted whole-row window, including its 700 px overscan and any pinned row. Start at most 30 seconds before expiry, send no more than 80 distinct photo IDs per request, and never re-sign an event's full 10,000-photo client collection.
- The publish Bucket remains private. Do not introduce public ACLs, CDN authentication, application proxy streaming, or claims of immediate revocation; an already signed display URL may remain usable for at most its remaining 300-second TTL.
- `event_change_log.sequence` is monotonic within one event. SSE and JSON replay carry `photo.published`, `photo.hidden`, `photo.restored`, and `photo.trashed`; upserts are projected against current visibility so replay cannot resurrect a hidden or trashed photo.
- Keep publication and event-change writes upload-owned: `commitPublishedAttempt(tx, input)` remains the sole publication CAS and calls `appendEventChange(tx: DbTransaction, input: { eventId: string; type: "photo.published" | "photo.hidden" | "photo.restored" | "photo.trashed"; photoId: string }): Promise<{ sequence: bigint }>` in that transaction. This plan reads the committed rows and must not redefine either writer.
- Deliver committed live changes to connected clients within five seconds. Send an SSE heartbeat every 25 seconds; after 30 seconds without a usable SSE connection, poll JSON changes every 15 seconds from the last applied sequence.
- Use desktop target row height 220 px with 10 px gaps and, below 768 px, target row height 140 px with 6 px gaps. Every non-final row's internal remainder is at most `gap + 1 px`; final rows are left aligned and never forcibly stretched.
- While a live event has an incomplete row, retain it until its target-height coverage reaches 70%; after the event ends, show the final partial row without reordering.
- At most 80 photo elements may be mounted. The depth effect may alter only visible mounted peers and at most 40 of them.
- Desktop hover feedback completes within 160 ms and is bounded by 2 degrees perspective and `scale(1.015)`; touch devices have no hover treatment.
- Viewer opening/closing uses transform/opacity over 360 ms without document reflow; peers use `scale(0.94)`, brightness 55%, and blur 2 px.
- Under `prefers-reduced-motion: reduce`, use a 120 ms opacity-only transition with no perspective, transform, blur, or animated displacement.
- Render accurate width/height attributes and responsive `srcset`; load cover/thumb assets initially, display assets only for viewing, and download JPEGs only on an explicit download action.
- The 10,000-photo acceptance gate requires list API p95 below 500 ms, no main-thread task above 100 ms during viewer open/close, and sustained animation at 50 FPS or higher on the documented baseline host.
- Do not log signed query strings, OSS credentials, session tokens, original filenames, or raw search queries. Public errors expose stable problem codes without internal stacks.

---

## File Structure

```text
packages/contracts/src/public-gallery.ts       # Public DTOs, feature policy, cursors, changes
packages/contracts/src/index.ts                # Export the public-gallery contract
packages/db/src/repositories/public-gallery.ts # Published-photo/event reads and keyset neighbors
packages/db/src/repositories/event-change-reader.ts # Ordered change-log reads/current-state projection inputs
packages/db/src/schema/photos.ts               # Public-search generated column/index additions
packages/db/src/schema/event-change-log.ts     # Notification trigger mapping only; writer is upload-owned
packages/db/migrations/0006_public_gallery.sql # Search, keyset, and sequence indexes
packages/db/migrations/0007_public_change_notify.sql # Commit-time LISTEN/NOTIFY trigger
packages/oss/src/presign-get.ts                # Exact object-version short GET signatures
packages/oss/src/index.ts                      # Export the GET signer

apps/web/src/server/public/public-errors.ts    # Uniform 404/400 public error mapping
apps/web/src/server/public/feature-policy.ts   # UI/API action authorization
apps/web/src/server/public/public-gallery.service.ts # Event/list/detail projections
apps/web/src/server/public/public-asset.service.ts   # Revalidate then sign thumb/display/download
apps/web/src/server/public/event-change.service.ts   # Safe change projection and URL refresh
apps/web/src/server/public/event-change-listener.ts  # One PostgreSQL LISTEN connection
apps/web/src/server/public/public-change-hub.ts      # Per-event replay/fan-out/safety polling
apps/web/src/server/composition.ts                   # Bound view counter and schema-version gates

apps/web/src/app/api/public/events/[slug]/route.ts
apps/web/src/app/api/public/events/[slug]/photos/route.ts
apps/web/src/app/api/public/events/[slug]/photos/[photoId]/route.ts
apps/web/src/app/api/public/events/[slug]/photo-assets/route.ts
apps/web/src/app/api/public/events/[slug]/changes/route.ts
apps/web/src/app/api/public/events/[slug]/stream/route.ts
apps/web/src/app/api/public/photos/[photoId]/download/route.ts
apps/web/src/app/a/[eventSlug]/page.tsx
apps/web/src/app/a/[eventSlug]/photo/[photoId]/page.tsx
apps/web/src/app/a/[eventSlug]/not-found.tsx

apps/web/src/features/public-gallery/PublicGalleryPage.tsx
apps/web/src/features/public-gallery/PublicGalleryPage.module.css
apps/web/src/features/public-gallery/GalleryToolbar.tsx
apps/web/src/features/public-gallery/ShareDialog.tsx
apps/web/src/features/public-gallery/live-reducer.ts
apps/web/src/features/public-gallery/use-live-gallery.ts
apps/web/src/features/public-gallery/public-asset-refresh.ts
apps/web/src/features/public-gallery/justified-rows.ts
apps/web/src/features/public-gallery/row-virtualizer.ts
apps/web/src/features/public-gallery/VirtualizedPhotoWall.tsx
apps/web/src/features/public-gallery/VirtualizedPhotoWall.module.css
apps/web/src/features/public-gallery/viewer-machine.ts
apps/web/src/features/public-gallery/depth-targets.ts
apps/web/src/features/public-gallery/DepthViewer.tsx
apps/web/src/features/public-gallery/DepthViewer.module.css

playwright.config.ts                            # Named desktop/mobile browser projects
infra/nginx/photo-live.conf                     # Unbuffered SSE proxy policy
packages/db/tests/integration/migrations.test.ts # Exact ordered migration/readiness version gate
tests/unit/public-feature-policy.test.ts
tests/unit/photo-cursor.test.ts
tests/unit/public-asset-service.test.ts
tests/unit/event-change-projection.test.ts
tests/unit/live-reducer.test.ts
tests/unit/public-asset-refresh.test.ts
tests/unit/justified-rows.test.ts
tests/unit/row-virtualizer.test.ts
tests/unit/viewer-machine.test.ts
tests/integration/public-gallery-api.test.ts
tests/integration/public-changes-api.test.ts
tests/integration/public-sse.test.ts
apps/web/tests/e2e/public-gallery.spec.ts
apps/web/tests/e2e/public-gallery-live.spec.ts
apps/web/tests/e2e/public-gallery-viewer.spec.ts
apps/web/tests/e2e/public-gallery-visual.spec.ts
tests/perf/public-gallery-api.k6.ts
tests/perf/public-gallery-browser.mjs
tests/perf/public-gallery-sse.mjs
scripts/seed/public-gallery-perf.ts
```

### Task 1: Lock Public Contracts, Search Data, and Stable Keyset Reads

**Files:**
- Create: `packages/contracts/src/public-gallery.ts`
- Modify: `packages/contracts/src/index.ts`
- Modify: `packages/contracts/package.json`
- Modify: `packages/db/src/schema/photos.ts`
- Create: `packages/db/src/repositories/public-gallery.ts`
- Modify: `packages/db/src/index.ts`
- Create: `packages/db/migrations/0006_public_gallery.sql`
- Modify: `apps/web/src/server/composition.ts`
- Modify: `packages/db/tests/integration/migrations.test.ts`
- Test: `tests/unit/photo-cursor.test.ts`
- Test: `tests/integration/public-gallery-api.test.ts`

**Interfaces:**
- Consumes: `EventStatus`, `EventFeatureFlags`, `EventPresentation`, and `EventPublicSummary` from `packages/contracts/src/events.ts`; `PhotoStatus` and `PhotoVariantKind` from `packages/contracts/src/photos.ts`; `DbClient` and `DbTransaction` from `packages/db/src/client.ts`; `events`, `photos`, and `photoVariants` from the foundation/upload plans.
- Produces: `PublicEventDto`, `PublicPhotoDto`, `PublicPhotoDetailDto`, `PublicPhotoPage`, `PublicPhotoAssetRefreshResult`, `PhotoCursor`, `encodePhotoCursor()`, `decodePhotoCursor()`, `findPublicEvent()`, `listPublishedPhotoRows()`, `findPublishedPhotoWithNeighbors()`, and `findSignableVariant()`.

Add the explicit `"./public-gallery": "./src/public-gallery.ts"` export before using `@team-photo/contracts/public-gallery`; keep the root index re-export for callers that do not need a subpath.

- [ ] **Step 1: Write failing cursor and repository tests**

```ts
import { describe, expect, it } from "vitest";
import { decodePhotoCursor, encodePhotoCursor } from "@team-photo/contracts/public-gallery";

describe("photo cursor", () => {
  it("round-trips the complete keyset without exposing JSON", () => {
    const encoded = encodePhotoCursor({
      publishedAt: "2026-08-12T12:00:00.123Z",
      id: "018f6b5a-9d93-7d4e-9188-8ea557fe1261",
    });
    expect(encoded).not.toContain("publishedAt");
    expect(decodePhotoCursor(encoded)).toEqual({
      publishedAt: "2026-08-12T12:00:00.123Z",
      id: "018f6b5a-9d93-7d4e-9188-8ea557fe1261",
    });
  });

  it.each(["", "not-base64", "e30", "eyJ2IjoyfQ"])("rejects %s", (value) => {
    expect(() => decodePhotoCursor(value)).toThrowError("INVALID_PHOTO_CURSOR");
  });
});
```

```ts
it("does not duplicate or skip equal-timestamp photos across pages", async () => {
  const event = await seedPublicEvent({ searchEnabled: true });
  const ids = await seedPublishedPhotos(event.id, {
    count: 5,
    publishedAt: new Date("2026-08-12T12:00:00.000Z"),
  });
  const first = await listPublishedPhotoRows(db, { eventId: event.id, limit: 2 });
  const second = await listPublishedPhotoRows(db, {
    eventId: event.id,
    limit: 3,
    cursor: first.nextCursor ?? undefined,
  });
  expect([...first.items, ...second.items].map((photo) => photo.id)).toEqual(
    [...ids].sort().reverse(),
  );
});

it("searches normalized basename but never selects it into a public row", async () => {
  const event = await seedPublicEvent({ searchEnabled: true });
  await seedPhoto(event.id, {
    displayNumber: 42,
    normalizedBasename: "晚宴 team final",
    status: "published",
  });
  const byNumber = await listPublishedPhotoRows(db, { eventId: event.id, query: "42", limit: 20 });
  const byName = await listPublishedPhotoRows(db, { eventId: event.id, query: "TEAM", limit: 20 });
  expect(byNumber.items).toHaveLength(1);
  expect(byName.items).toHaveLength(1);
  expect(JSON.stringify(byName.items)).not.toContain("晚宴 team final");
});
```

Also extend `packages/db/tests/integration/migrations.test.ts` with the public-gallery gate:

```ts
import { REQUIRED_SCHEMA_VERSION } from "../../../../apps/web/src/server/composition";

it("applies the public-gallery migration and requires it at startup", async () => {
  await runMigrations(pool);
  const rows = await pool.query(
    "select version from app_schema_migrations order by version",
  );
  expect(rows.rows.map((row) => row.version)).toEqual([
    "0001_core",
    "0002_admin",
    "0003_storage",
    "0004_events",
    "0005_upload_pipeline",
    "0006_public_gallery",
  ]);
  expect(REQUIRED_SCHEMA_VERSION).toBe("0006_public_gallery");
});
```

- [ ] **Step 2: Run the focused tests and verify the missing contracts/repository fail**

Run:

```bash
pnpm vitest run tests/unit/photo-cursor.test.ts tests/integration/public-gallery-api.test.ts
pnpm test:integration -- packages/db/tests/integration/migrations.test.ts
```

Expected: FAIL because `@team-photo/contracts/public-gallery`, `listPublishedPhotoRows`, migration `0006_public_gallery.sql`, and the updated required schema version do not exist.

- [ ] **Step 3: Add exact contracts, cursor validation, indexes, and keyset queries**

```ts
export interface PhotoCursor {
  publishedAt: string;
  id: string;
}

export interface PublicEventDto {
  slug: string;
  name: string;
  description: string | null;
  eventDate: string | null;
  location: string | null;
  status: "live" | "ended" | "archived";
  photoCount: number;
  viewCount: number;
  templateKey: "depth-gallery-v1";
  featureFlags: EventFeatureFlags;
  slideshowIntervalSeconds: 2 | 5 | 10 | 15;
  transitionIntensity: "standard" | "reduced";
  presentation: Pick<EventPresentation, "coverFocus" | "coverHeight" | "overlayOpacity" | "titleAlignment" | "themeColor">;
  cover: PublicEventAssetDto | null;
  mobileCover: PublicEventAssetDto | null;
  logo: PublicEventAssetDto | null;
}

export interface PublicPhotoDto {
  id: string;
  displayNumber: number;
  width: number;
  height: number;
  capturedAt: string | null;
  publishedAt: string;
  cursor: string;
  thumb: PublicSignedAsset;
  display: PublicSignedAsset;
}

export interface PublicSignedAsset {
  url: string;
  expiresAt: string;
  width: number;
  height: number;
}

export interface PublicPhotoAssetRefreshResult {
  assets: readonly { photoId: string; thumb: PublicSignedAsset }[];
  notVisiblePhotoIds: readonly string[];
}

export interface PublicEventAssetDto extends PublicSignedAsset {
  slot: "desktop-cover" | "mobile-cover" | "logo";
  mimeType: "image/jpeg" | "image/png" | "image/webp";
}

export interface PublicPhotoPage {
  items: PublicPhotoDto[];
  nextCursor: string | null;
  latestSequence: string;
}

export function encodePhotoCursor(cursor: PhotoCursor): string;
export function decodePhotoCursor(value: string): PhotoCursor;
```

Read `latestSequence` first inside a repeatable-read transaction, then read the event summary and first photo page in that same snapshot; the response waterline therefore never advances past a photo omitted from the snapshot. Add a concurrent publish barrier test proving that connecting `/changes`/SSE after the returned sequence cannot permanently miss the photo.

Implement the query predicate exactly as:

```sql
WHERE event_id = $1
  AND status = 'published'
  AND ($2::timestamptz IS NULL OR (published_at, id) < ($2, $3::uuid))
  AND (
    $4::text IS NULL
    OR display_number::text LIKE $4 || '%'
    OR normalized_basename LIKE '%' || lower($4) || '%'
  )
ORDER BY published_at DESC, id DESC
LIMIT $5
```

Migration `0006_public_gallery.sql` must create these exact indexes, using the upload plan's actual table/column casing in the generated Drizzle schema:

```sql
CREATE INDEX photos_public_latest_idx
  ON photos (event_id, published_at DESC, id DESC)
  WHERE status = 'published';
CREATE INDEX photos_public_number_idx
  ON photos (event_id, (display_number::text) text_pattern_ops)
  WHERE status = 'published';
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX photos_public_basename_trgm_idx
  ON photos USING gin (normalized_basename gin_trgm_ops)
  WHERE status = 'published';
```

`normalized_basename` is private storage metadata: normalize to Unicode NFKC, take only the basename, lowercase it, cap it at 255 Unicode scalar values, and never include it in `PublicPhotoRow` or a route response.

In the same change, set `REQUIRED_SCHEMA_VERSION = "0006_public_gallery"` in `apps/web/src/server/composition.ts`. The migration, startup compatibility gate, and exact migration-order assertion must land in this task's single commit.

- [ ] **Step 4: Run unit/integration tests and inspect the query plan**

Run:

```bash
pnpm vitest run tests/unit/photo-cursor.test.ts tests/integration/public-gallery-api.test.ts
pnpm test:integration -- packages/db/tests/integration/migrations.test.ts
pnpm db:migrate:test
pnpm vitest run tests/integration/public-gallery-api.test.ts --testNamePattern "uses the public latest index"
```

Expected: all tests PASS; the applied versions end at `0006_public_gallery`, startup requires that same version, and the named integration test executes `EXPLAIN (FORMAT JSON)` through `DbClient`, reports `photos_public_latest_idx`, no `Offset`, and no sequential scan of all 10,000 photo rows.

- [ ] **Step 5: Commit the public read model**

```bash
git add packages/contracts/package.json packages/contracts/src/public-gallery.ts packages/contracts/src/index.ts packages/db/src/schema/photos.ts packages/db/src/repositories/public-gallery.ts packages/db/src/index.ts packages/db/migrations/0006_public_gallery.sql apps/web/src/server/composition.ts packages/db/tests/integration/migrations.test.ts tests/unit/photo-cursor.test.ts tests/integration/public-gallery-api.test.ts
git commit -m "feat: add public gallery read model"
```

### Task 2: Add Visibility-Checked Short OSS GET Signatures

**Files:**
- Create: `packages/oss/src/presign-get.ts`
- Modify: `packages/oss/src/index.ts`
- Create: `apps/web/src/server/public/public-errors.ts`
- Create: `apps/web/src/server/public/feature-policy.ts`
- Create: `apps/web/src/server/public/public-asset.service.ts`
- Test: `tests/unit/public-feature-policy.test.ts`
- Test: `tests/unit/public-asset-service.test.ts`

**Interfaces:**
- Consumes: `findPublicEvent()` and `findSignableVariant()` from Task 1; storage-config version resolution and decrypted server credentials from the foundation plan; `PhotoVariantKind` and winning `photoVariants` rows from the upload plan.
- Produces: `PublicNotFoundError`, `PublicBadRequestError`, `assertPublicAction()`, `presignGetObject()`, `signPublicAsset()`, `signPublicThumbForEvent()`, `signPublicEventAsset()`, and `signPublicPhoto()` for all public routes and change projections.

- [ ] **Step 1: Write failing policy, TTL, and stale-visibility tests**

```ts
import { describe, expect, it, vi } from "vitest";
import { assertPublicAction } from "@/server/public/feature-policy";

it.each([
  ["search", { searchEnabled: false }],
  ["download", { publicDownloadEnabled: false }],
] as const)("returns indistinguishable not-found for disabled %s", (action, flags) => {
  expect(() => assertPublicAction({ ...allFeaturesEnabled, ...flags }, action))
    .toThrowError("PUBLIC_NOT_FOUND");
});

it.each(["browse", "share", "autoplay"] as const)(
  "does not block base browsing when %s UI capability is disabled",
  (action) => {
    expect(() => assertPublicAction(allFeaturesDisabled, action === "browse" ? action : "browse"))
      .not.toThrow();
  },
);
```

```ts
it("re-reads visibility immediately before signing and uses variant TTLs", async () => {
  const presign = vi.fn().mockResolvedValue({
    url: "https://publish.example/object?redacted",
    expiresAt: new Date("2026-08-12T12:05:00.000Z"),
  });
  const service = createPublicAssetService({ db, presign, clock: fixedClock("2026-08-12T12:00:00.000Z") });
  await seedPublishedPhotoWithWinningVariants("photo-1");
  await expect(service.signPublicAsset({ photoId: "photo-1", kind: "display" })).resolves.toMatchObject({ expiresAt: "2026-08-12T12:05:00.000Z" });
  expect(presign).toHaveBeenLastCalledWith(expect.objectContaining({ expiresInSeconds: 300 }));

  await hidePhoto("photo-1");
  await expect(service.signPublicAsset({ photoId: "photo-1", kind: "display" }))
    .rejects.toThrowError("PUBLIC_NOT_FOUND");
  expect(presign).toHaveBeenCalledTimes(1);
});

it("signs download for 120 seconds and only when the event switch is enabled", async () => {
  const presign = vi.fn().mockResolvedValue({
    url: "https://publish.example/object?redacted",
    expiresAt: new Date("2026-08-12T12:02:00.000Z"),
  });
  const service = createPublicAssetService({ db, presign, clock: fixedClock("2026-08-12T12:00:00.000Z") });
  const { eventId } = await seedPublishedPhotoWithWinningVariants("photo-1", { publicDownloadEnabled: true });
  await expect(service.signPublicAsset({ photoId: "photo-1", kind: "download" }))
    .resolves.toMatchObject({ expiresAt: "2026-08-12T12:02:00.000Z" });
  expect(presign).toHaveBeenLastCalledWith(expect.objectContaining({ expiresInSeconds: 120 }));
  await disableFeature(eventId, "publicDownloadEnabled");
  await expect(service.signPublicAsset({ photoId: "photo-1", kind: "download" }))
    .rejects.toThrowError("PUBLIC_NOT_FOUND");
});
```

- [ ] **Step 2: Run tests and verify they fail before any URL can be signed**

Run:

```bash
pnpm vitest run tests/unit/public-feature-policy.test.ts tests/unit/public-asset-service.test.ts
```

Expected: FAIL because `assertPublicAction`, `createPublicAssetService`, and `presignGetObject` are absent.

- [ ] **Step 3: Implement exact-object signing behind a current-state guard**

```ts
export interface PresignGetObjectInput {
  region: string;
  endpoint: string;
  bucket: string;
  key: string;
  versionId: string;
  credential: StorageRuntimeConfig["credential"];
  cname: boolean;
  expiresInSeconds: 120 | 300;
  responseContentType: "image/webp" | "image/jpeg" | "image/png";
  responseContentDisposition?: string;
}

export interface PresignedGet {
  url: string;
  expiresAt: Date;
}

export function presignGetObject(input: PresignGetObjectInput): Promise<PresignedGet>;
export function signPublicThumbForEvent(input: { eventId: string; photoId: string }): Promise<PublicSignedAsset>;
export function signPublicEventAsset(input: { eventId: string; slot: "desktop-cover" | "mobile-cover" | "logo" }): Promise<PublicEventAssetDto | null>;
export function signPublicPhoto(input: { eventId: string; photoId: string }): Promise<PublicPhotoDto>;
```

```ts
const TTL_SECONDS = { thumb: 300, display: 300, download: 120 } as const;

export async function signPublicAsset(input: {
  photoId: string;
  kind: "thumb" | "display" | "download";
}): Promise<PublicSignedAsset> {
  const row = await findSignableVariant(db, input);
  if (!row || row.photoStatus !== "published" || !["live", "ended", "archived"].includes(row.eventStatus)) {
    throw new PublicNotFoundError();
  }
  if (input.kind === "download") assertPublicAction(row.featureFlags, "download");
  const runtime = await storageRuntimeResolver.resolve(row.storageConfigVersionId);
  const ttlSeconds = TTL_SECONDS[input.kind];
  const signed = await presignGetObject({
    region: runtime.region,
    endpoint: runtime.imageCname ?? runtime.externalEndpoint,
    bucket: row.bucket,
    key: row.key,
    versionId: row.versionId,
    credential: runtime.credential,
    cname: runtime.imageCname !== null,
    expiresInSeconds: ttlSeconds,
    responseContentType: input.kind === "download" ? "image/jpeg" : "image/webp",
    responseContentDisposition: input.kind === "download"
      ? `attachment; filename="photo-${row.displayNumber}.jpg"`
      : undefined,
  });
  return { url: signed.url, expiresAt: signed.expiresAt.toISOString(), width: row.width, height: row.height };
}
```

`findSignableVariant()` returns the event-pinned `storageConfigVersionId`. Resolve the winning variant through the photo's committed attempt/generation reference, not by “latest object” or Key prefix, then create/bind the signer from that exact runtime Region, credential revision, endpoint, and CNAME mode. Keep the full signed URL out of structured logs; log only `{ eventId, photoId, kind, expiresAt }`.

`signPublicEventAsset()` re-checks that the event is public and reads the current immutable asset binding before signing its exact Key/version for 300 seconds. `signPublicPhoto()` reads the current published photo row, signs thumb/display only after that read, and returns the public DTO without basename, original filename, Bucket, Key, or version ID. `signPublicThumbForEvent()` uses the same current-state guard but additionally requires the photo row's `eventId` to equal its input event; a public photo from another event is indistinguishable from hidden/missing and is never signed.

- [ ] **Step 4: Run unit tests and the no-secret logging assertion**

Run:

```bash
pnpm vitest run tests/unit/public-feature-policy.test.ts tests/unit/public-asset-service.test.ts
pnpm lint
```

Expected: PASS; the logger-spy assertion finds no `Signature=`, `security-token`, AccessKey ID, original filename, or raw OSS URL query string.

- [ ] **Step 5: Commit the signing boundary**

```bash
git add packages/oss/src/presign-get.ts packages/oss/src/index.ts apps/web/src/server/public/public-errors.ts apps/web/src/server/public/feature-policy.ts apps/web/src/server/public/public-asset.service.ts tests/unit/public-feature-policy.test.ts tests/unit/public-asset-service.test.ts
git commit -m "feat: sign visible public photo variants"
```

### Task 3: Expose Public Event, List, Detail, Asset Refresh, Download, and Page Shell

**Files:**
- Create: `apps/web/src/server/public/public-gallery.service.ts`
- Create: `apps/web/src/app/api/public/events/[slug]/route.ts`
- Create: `apps/web/src/app/api/public/events/[slug]/photos/route.ts`
- Create: `apps/web/src/app/api/public/events/[slug]/photos/[photoId]/route.ts`
- Create: `apps/web/src/app/api/public/events/[slug]/photo-assets/route.ts`
- Create: `apps/web/src/app/api/public/photos/[photoId]/download/route.ts`
- Create: `apps/web/src/app/a/[eventSlug]/page.tsx`
- Create: `apps/web/src/app/a/[eventSlug]/not-found.tsx`
- Create: `apps/web/src/features/public-gallery/PublicGalleryPage.tsx`
- Create: `apps/web/src/features/public-gallery/PublicGalleryPage.module.css`
- Create: `apps/web/src/features/public-gallery/GalleryToolbar.tsx`
- Create: `apps/web/src/features/public-gallery/ShareDialog.tsx`
- Modify: `apps/web/src/server/composition.ts`
- Modify: `apps/web/src/server/env.ts`
- Modify: `.env.example`
- Modify: `apps/web/package.json`
- Modify: `pnpm-lock.yaml`
- Modify: `playwright.config.ts`
- Modify: `tests/integration/public-gallery-api.test.ts`
- Test: `apps/web/tests/e2e/public-gallery.spec.ts`

**Interfaces:**
- Consumes: Task 1's public repositories/contracts, Task 2's `assertPublicAction()`, `signPublicAsset()`, `signPublicThumbForEvent()`, and `signPublicEventAsset()`; the foundation plan's immutable event assets and `recordPublicEventView(deps, eventId, visitorDigest, now, tx?)` implementation.
- Produces: a composition-bound `PublicViewCounter.recordView(eventId, visitorDigest, now)`, `getPublicEvent()`, `getPublicPhotoPage()`, `getPublicPhotoDetail()`, `refreshPublicThumbAssets()`, `requestPublicDownload()`, event/list/detail/batch-asset/download route handlers, and `PublicGalleryPage` for later live/layout/viewer tasks.

- [ ] **Step 1: Write failing lifecycle, search-policy, detail, and download tests**

```ts
describe("public gallery routes", () => {
  it.each(["draft", "missing"])("returns 404 for %s events", async (state) => {
    const slug = state === "missing" ? "unknown-event" : (await seedEvent({ status: "draft" })).slug;
    expect((await request.get(`/api/public/events/${slug}`)).status).toBe(404);
    expect((await request.get(`/a/${slug}`)).status).toBe(404);
  });

  it.each(["live", "ended", "archived"] as const)("serves %s events", async (status) => {
    const event = await seedEvent({ status });
    expect((await request.get(`/api/public/events/${event.slug}`)).status).toBe(200);
  });

  it("uses 404 for a disabled search without suppressing the unfiltered list", async () => {
    const event = await seedEvent({ status: "live", searchEnabled: false });
    expect((await request.get(`/api/public/events/${event.slug}/photos?query=42`)).status).toBe(404);
    expect((await request.get(`/api/public/events/${event.slug}/photos`)).status).toBe(200);
  });

  it("returns only published neighbors in stable visual order", async () => {
    const { event, current, hidden } = await seedNeighborFixture();
    const response = await request.get(`/api/public/events/${event.slug}/photos/${current.id}`);
    expect(response.status).toBe(200);
    expect(response.body.previous?.id).not.toBe(hidden.id);
    expect(response.body.next?.id).not.toBe(hidden.id);
  });

  it("rechecks the switch and current status for every download", async () => {
    const { event, photo } = await seedPublishedFixture({ publicDownloadEnabled: false });
    expect((await request.post(`/api/public/photos/${photo.id}/download`)).status).toBe(404);
    await enableFeature(event.id, "publicDownloadEnabled");
    expect((await request.post(`/api/public/photos/${photo.id}/download`)).body.asset.expiresAt)
      .toBe("2026-08-12T12:02:00.000Z");
    await hidePhoto(photo.id);
    expect((await request.post(`/api/public/photos/${photo.id}/download`)).status).toBe(404);
  });

  it("batch-refreshes only currently visible thumbs for the requested event", async () => {
    const event = await seedEvent({ status: "live" });
    const visible = await seedPublishedPhoto(event.id);
    const hidden = await seedPublishedPhoto(event.id);
    const foreign = await seedPublishedPhoto((await seedEvent({ status: "live" })).id);
    await hidePhoto(hidden.id);
    clock.set("2026-08-12T12:04:31.000Z");

    const response = await request
      .post(`/api/public/events/${event.slug}/photo-assets`)
      .send({ photoIds: [visible.id, hidden.id, foreign.id] });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      assets: [{
        photoId: visible.id,
        thumb: expect.objectContaining({ expiresAt: "2026-08-12T12:09:31.000Z" }),
      }],
      notVisiblePhotoIds: [hidden.id, foreign.id],
    });
    expect(JSON.stringify(response.body)).not.toMatch(/bucket|objectKey|versionId|Signature=/i);
  });

  it.each([
    { photoIds: Array.from({ length: 81 }, (_, index) => uuidFor(index)) },
    { photoIds: [uuidFor(1), uuidFor(1)] },
    { photoIds: ["not-a-uuid"] },
  ])("rejects an unbounded or ambiguous asset-refresh body", async (body) => {
    const event = await seedEvent({ status: "live" });
    expect((await request.post(`/api/public/events/${event.slug}/photo-assets`).send(body)).status)
      .toBe(400);
  });

  it("counts one approximate view per event visitor cookie per 30 minutes", async () => {
    const event = await seedEvent({ status: "live", viewCount: 0 });
    const visitor = request.agent();
    await visitor.get(`/api/public/events/${event.slug}`);
    await visitor.get(`/api/public/events/${event.slug}`);
    expect((await getEvent(event.id)).viewCount).toBe(1);
    clock.advanceBy(30 * 60_000 + 1);
    await visitor.get(`/api/public/events/${event.slug}`);
    expect((await getEvent(event.id)).viewCount).toBe(2);
  });

  it("uses a dedicated visitor HMAC pepper and fails startup when it is missing", async () => {
    expect(visitorDigest("opaque-cookie", env.PUBLIC_VISITOR_HMAC_PEPPER_B64))
      .not.toBe(uploadSessionDigest("opaque-cookie", env.UPLOAD_TOKEN_HMAC_PEPPER_B64));
    expect(() => parseServerEnv(without("PUBLIC_VISITOR_HMAC_PEPPER_B64")))
      .toThrowError("PUBLIC_VISITOR_HMAC_PEPPER_B64");
  });
});
```

```ts
test("toolbar renders only enabled public actions", async ({ page }) => {
  const event = await seedPublicEvent({
    searchEnabled: false,
    autoplayEnabled: true,
    shareEnabled: false,
    publicDownloadEnabled: false,
  });
  await page.goto(`/a/${event.slug}`);
  await expect(page.getByRole("searchbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "自动播放" })).toBeVisible();
  await expect(page.getByRole("button", { name: "分享" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "高清下载" })).toHaveCount(0);
});

test("share opens a viewing-only QR with the canonical public URL", async ({ page }) => {
  const event = await seedPublicEvent({ shareEnabled: true });
  await page.goto(`/a/${event.slug}`);
  await page.getByRole("button", { name: "分享" }).click();
  const dialog = page.getByRole("dialog", { name: "分享活动" });
  await expect(dialog).toHaveAttribute("data-share-url", `https://photos.example.test/a/${event.slug}`);
  await expect(dialog.getByRole("img", { name: "活动观看二维码" })).toBeVisible();
  await expect(dialog).not.toContainText("#code=");
});
```

Before the first named-project invocation in Step 2, add `devices` to the existing Playwright import:

```ts
import { defineConfig, devices } from "@playwright/test";
```

Then set the existing `defineConfig({ ... })` object's `projects` property to the following value while preserving its existing `testDir`, `webServer`, retries, and reporter settings:

```ts
projects: [
  { name: "desktop-chrome", use: { ...devices["Desktop Chrome"] } },
  { name: "mobile-safari", use: { ...devices["iPhone 15"] } },
  { name: "android-chrome", use: { ...devices["Pixel 7"] } },
],
```

These are the only project names used later in this plan; do not rely on Playwright's unnamed default project.

- [ ] **Step 2: Run integration/E2E tests and verify the routes are absent**

Run:

```bash
pnpm vitest run tests/integration/public-gallery-api.test.ts
pnpm playwright test apps/web/tests/e2e/public-gallery.spec.ts --project=desktop-chrome
```

Expected: FAIL with route `404` for the live fixture and missing `PublicGalleryPage`/toolbar locators.

- [ ] **Step 3: Implement thin routes, strict input parsing, and the server-rendered shell**

```ts
export interface PublicViewCounter {
  recordView(
    eventId: string,
    visitorDigest: string,
    now: Date,
  ): Promise<{ counted: boolean; viewCount: number }>;
}

export interface PublicGalleryService {
  getPublicEvent(input: { slug: string; visitorDigest: string; now: Date }): Promise<PublicEventDto>;
  getPublicPhotoPage(input: {
    slug: string;
    cursor?: string;
    query?: string;
    limit: number;
  }): Promise<PublicPhotoPage>;
  getPublicPhotoDetail(input: { slug: string; photoId: string }): Promise<PublicPhotoDetailDto>;
  refreshPublicThumbAssets(input: {
    slug: string;
    photoIds: readonly string[];
  }): Promise<PublicPhotoAssetRefreshResult>;
  requestPublicDownload(photoId: string): Promise<{ asset: PublicSignedAsset }>;
}
```

Implement the adapter next to the public service and bind the foundation dependency exactly once in `apps/web/src/server/composition.ts`:

```ts
export function bindPublicViewCounter(deps: EventViewServiceDeps): PublicViewCounter {
  return {
    recordView: (eventId, visitorDigest, now) =>
      recordPublicEventView(deps, eventId, visitorDigest, now),
  };
}

const publicViewCounter = bindPublicViewCounter(eventViewServiceDeps);
```

Pass that `publicViewCounter` as the `viewCounter` member when composition creates `PublicGalleryService`; no route or public service receives raw `EventViewServiceDeps`. Add a required, independent 32-byte base64 `PUBLIC_VISITOR_HMAC_PEPPER_B64` to `apps/web/src/server/env.ts` and `.env.example`; reject missing, malformed, or equal-to-`UPLOAD_TOKEN_HMAC_PEPPER_B64` values at startup.

For the list route, accept `limit` from 1 through 80 and default to 40. Reject malformed cursors, invalid UUIDs, empty normalized queries, queries over 100 Unicode scalar values, or duplicate scalar parameters with `400 { code: "INVALID_PUBLIC_QUERY" }`. A disabled search is deliberately different: return the same `404 { code: "PUBLIC_NOT_FOUND" }` as an invisible event.

`POST /api/public/events/{slug}/photo-assets` accepts exactly `{ photoIds: string[] }`: require 1–80 distinct canonical UUIDs, reject unknown object keys, duplicates, malformed JSON, or an oversized set with `400 { code: "INVALID_PUBLIC_QUERY" }`, and return `Cache-Control: private, no-store`. `refreshPublicThumbAssets()` resolves one currently public event without recording another view, then signs with concurrency eight by calling `signPublicThumbForEvent({ eventId, photoId })` for each requested ID. Preserve request order. Convert only per-photo `PublicNotFoundError` results—hidden, trashed, deleted, foreign-event, or missing rows—into `notVisiblePhotoIds`; propagate storage/signing failures so the client can retry them. The success response is exactly `PublicPhotoAssetRefreshResult`, contains only fresh thumb URL/dimensions/`expiresAt`, and never includes display URLs, filenames, Bucket, Key, version ID, or credentials.

The detail contract defines navigation relative to `published_at DESC, id DESC`:

```ts
export interface PublicPhotoDetailDto {
  photo: PublicPhotoDto;
  previous: { id: string; cursor: string } | null; // visually before/currently newer
  next: { id: string; cursor: string } | null;     // visually after/currently older
}
```

Route error handling must be exhaustive and must not serialize internal messages:

```ts
try {
  return Response.json(await publicGallery.getPublicPhotoPage(input));
} catch (error) {
  if (error instanceof PublicNotFoundError) {
    return Response.json({ code: "PUBLIC_NOT_FOUND" }, { status: 404 });
  }
  if (error instanceof PublicBadRequestError) {
    return Response.json({ code: "INVALID_PUBLIC_QUERY" }, { status: 400 });
  }
  throw error;
}
```

The route creates or reads a 128-bit CSPRNG opaque visitor cookie, HMACs it with the dedicated visitor pepper, and calls `getPublicEvent({ slug, visitorDigest, now })`; the service then calls only the injected `deps.viewCounter.recordView(eventId, visitorDigest, now)` once. It must not import or call the unbound foundation function, whose first argument is `EventViewServiceDeps`, nor read request-local state from globals. The cookie is `HttpOnly`, `Secure`, and `SameSite=Lax`; only its digest reaches persistence. The foundation transaction increments the approximate counter at most once per event/cookie/30-minute window. `PublicGalleryPage` server-renders cover, optional mobile cover, Logo, name, description, date, location, live/ended status, approximate view/photo counts, theme color, and the first photo page. It sets explicit asset dimensions/focal positioning and passes feature flags to `GalleryToolbar`; it never renders a disabled control. Add `Referrer-Policy: strict-origin-when-cross-origin` and `Cache-Control: private, no-store` to API responses containing signed URLs.

`ShareDialog` reuses the upload plan's already locked `qrcode@1.5.4` and `@types/qrcode@1.5.6` dependencies to render an SVG from the canonical HTTPS event URL (or the current `/photo/{photoId}` deep link when opened from the viewer), exposes copy-link/Web Share actions, and labels the QR as viewing-only. It must never reuse or accept the upload bootstrap fragment. When `shareEnabled` is false, do not bundle or mount the dialog and do not render a share trigger. This task still owns the web manifest/lock changes required by its dedicated visitor-pepper configuration, but it must not add a second QR version.

- [ ] **Step 4: Run API, page, type, and accessibility smoke tests**

Run:

```bash
pnpm vitest run tests/integration/public-gallery-api.test.ts
pnpm playwright test --list
pnpm playwright test apps/web/tests/e2e/public-gallery.spec.ts --project=desktop-chrome
pnpm typecheck
pnpm lint
```

Expected: all commands PASS; `--list` reports `desktop-chrome`, `mobile-safari`, and `android-chrome`; responses contain no `normalizedBasename`, original filename, Bucket, Key, version ID, or storage credential; disabled controls are absent rather than CSS-hidden.

- [ ] **Step 5: Commit the public HTTP surface**

```bash
git add apps/web/package.json pnpm-lock.yaml playwright.config.ts apps/web/src/server/composition.ts apps/web/src/server/env.ts .env.example apps/web/src/server/public/public-gallery.service.ts apps/web/src/app/api/public/events apps/web/src/app/api/public/photos apps/web/src/app/a apps/web/src/features/public-gallery/PublicGalleryPage.tsx apps/web/src/features/public-gallery/PublicGalleryPage.module.css apps/web/src/features/public-gallery/GalleryToolbar.tsx apps/web/src/features/public-gallery/ShareDialog.tsx tests/integration/public-gallery-api.test.ts apps/web/tests/e2e/public-gallery.spec.ts
git commit -m "feat: expose public gallery routes"
```

### Task 4: Add Safe Sequenced JSON Change Replay

**Files:**
- Modify: `packages/contracts/src/public-gallery.ts`
- Create: `packages/db/src/repositories/event-change-reader.ts`
- Modify: `packages/db/src/index.ts`
- Create: `apps/web/src/server/public/event-change.service.ts`
- Create: `apps/web/src/app/api/public/events/[slug]/changes/route.ts`
- Test: `tests/unit/event-change-projection.test.ts`
- Test: `tests/integration/public-changes-api.test.ts`

**Interfaces:**
- Consumes: upload plan's `eventChangeLog` schema and `appendEventChange(tx, { eventId, type, photoId }): Promise<{ sequence: bigint }>`; Task 1's public photo read model; Task 2's current-state signer; Task 3's public errors.
- Produces: `PublicEventChange`, `PublicChangePage`, `readEventChanges()`, `projectPublicChange()`, `getPublicChanges()`, and `GET /api/public/events/{slug}/changes` for SSE catch-up and browser polling.

- [ ] **Step 1: Write failing projection and API replay tests**

```ts
it("serializes bigint sequences and returns ordered pages without gaps", async () => {
  const event = await seedEvent({ status: "live" });
  await seedChanges(event.id, [
    [1n, "photo.published", "p1"],
    [2n, "photo.hidden", "p1"],
    [3n, "photo.published", "p2"],
  ]);
  const first = await request.get(`/api/public/events/${event.slug}/changes?afterSequence=0&limit=2`);
  expect(first.body).toMatchObject({
    changes: [{ sequence: "1" }, { sequence: "2" }],
    lastSequence: "2",
    hasMore: true,
    retryAfterMs: 15000,
  });
  const second = await request.get(`/api/public/events/${event.slug}/changes?afterSequence=2&limit=2`);
  expect(second.body.changes.map((item: { sequence: string }) => item.sequence)).toEqual(["3"]);
});

it("never resurrects a photo that became hidden before replay", async () => {
  const event = await seedEvent({ status: "ended" });
  const photo = await seedPhoto(event.id, { status: "published" });
  await db.withTransaction((tx) => appendEventChange(tx, { eventId: event.id, type: "photo.published", photoId: photo.id }));
  await hidePhotoWithChange(photo.id);
  const page = await getPublicChanges({ slug: event.slug, afterSequence: "0", limit: 100 });
  expect(page.changes[0]).toEqual({
    sequence: "1",
    type: "photo.published",
    visible: false,
    photoId: photo.id,
  });
  expect(JSON.stringify(page)).not.toContain("Signature=");
});

it("projects restored-to-hidden as a tombstone rather than an upsert", async () => {
  const { event, photo } = await seedRestoredToHiddenFixture();
  const page = await getPublicChanges({ slug: event.slug, afterSequence: "0", limit: 100 });
  expect(page.changes.at(-1)).toEqual({
    sequence: expect.any(String),
    type: "photo.restored",
    visible: false,
    photoId: photo.id,
  });
});

it.each(["draft", "archived"])("does not expose a %s live-change feed", async (status) => {
  const event = await seedEvent({ status });
  expect((await request.get(`/api/public/events/${event.slug}/changes?afterSequence=0`)).status).toBe(404);
});
```

- [ ] **Step 2: Run the focused tests and verify projection/route failures**

Run:

```bash
pnpm vitest run tests/unit/event-change-projection.test.ts tests/integration/public-changes-api.test.ts
```

Expected: FAIL because `PublicEventChange`, `getPublicChanges`, and the `/changes` route do not exist.

- [ ] **Step 3: Implement current-state projection and the bounded JSON endpoint**

```ts
export type PublicEventChange =
  | {
      sequence: string;
      type: "photo.published" | "photo.restored";
      visible: true;
      photo: PublicPhotoDto;
    }
  | {
      sequence: string;
      type: "photo.published" | "photo.hidden" | "photo.restored" | "photo.trashed";
      visible: false;
      photoId: string;
    };

export interface PublicChangePage {
  changes: PublicEventChange[];
  lastSequence: string;
  hasMore: boolean;
  retryAfterMs: 15000;
}

export function readEventChanges(db: DbClient, input: { eventId: string; afterSequence: bigint; limit: number }): Promise<{ rows: readonly StoredEventChange[]; hasMore: boolean }>;
export function projectPublicChange(change: StoredEventChange): Promise<PublicEventChange>;
export function getPublicChanges(input: { slug: string; afterSequence: string; limit: number }): Promise<PublicChangePage>;
```

`readEventChanges(db, { eventId, afterSequence, limit })` uses `WHERE event_id = $1 AND sequence > $2 ORDER BY sequence ASC LIMIT $3 + 1`. `projectPublicChange()` preserves the stored event type and sequence. For `photo.hidden`/`photo.trashed`, emit a tombstone directly. For `photo.published`/`photo.restored`, re-read the current event/photo state: sign and emit an upsert only when it is currently public; otherwise emit `visible: false` with no URL. This deliberately makes replays conservative while preserving an audit-compatible event name.

Parse `afterSequence` as an unsigned decimal bigint and default it to `0`; accept limits 1 through 500 and default to 100. If a page is empty, return the requested `afterSequence` as `lastSequence`. For stored `photo.hidden` and `photo.trashed` rows, emit tombstones without querying or signing the photo.

- [ ] **Step 4: Run replay tests, migration tests, and response leak checks**

Run:

```bash
pnpm vitest run tests/unit/event-change-projection.test.ts tests/integration/public-changes-api.test.ts
pnpm test:integration
pnpm typecheck
```

Expected: PASS; sequences greater than JavaScript's safe integer round-trip as decimal strings; archived/draft feeds are `404`; every replay page is strictly ascending and contains no stale signed URL.

- [ ] **Step 5: Commit JSON replay**

```bash
git add packages/contracts/src/public-gallery.ts packages/db/src/repositories/event-change-reader.ts packages/db/src/index.ts apps/web/src/server/public/event-change.service.ts apps/web/src/app/api/public/events/[slug]/changes/route.ts tests/unit/event-change-projection.test.ts tests/integration/public-changes-api.test.ts
git commit -m "feat: add public change replay endpoint"
```

### Task 5: Multiplex PostgreSQL Notifications into Reliable SSE

**Files:**
- Create: `packages/db/migrations/0007_public_change_notify.sql`
- Modify: `packages/db/src/schema/event-change-log.ts`
- Modify: `apps/web/src/server/composition.ts`
- Create: `apps/web/src/server/public/event-change-listener.ts`
- Create: `apps/web/src/server/public/public-change-hub.ts`
- Create: `apps/web/src/app/api/public/events/[slug]/stream/route.ts`
- Create: `infra/nginx/photo-live.conf`
- Modify: `apps/web/package.json`
- Modify: `pnpm-lock.yaml`
- Modify: `packages/db/tests/integration/migrations.test.ts`
- Test: `tests/integration/public-sse.test.ts`

**Interfaces:**
- Consumes: Task 4's `getPublicChanges()` and `PublicEventChange`; the server-only `DATABASE_URL` already validated by foundation; upload-owned `appendEventChange(tx: DbTransaction, input: { eventId: string; type: EventChangeType; photoId: string }): Promise<{ sequence: bigint }>` without wrapping or redefining it. This task itself owns the dedicated web-side `pg.Client` dependency and its shutdown lifecycle.
- Produces: `EventChangeHint`, `PgEventChangeListener`, `PublicChangeHub.stream()`, SSE frames with `id`, event name, JSON data, 25-second comments, and the production Nginx streaming policy.

- [ ] **Step 1: Write failing commit-order, fan-out, gap-replay, and heartbeat tests**

```ts
it("does not notify before commit and emits once after commit", async () => {
  const hints: EventChangeHint[] = [];
  const unsubscribe = listener.subscribe((hint) => hints.push(hint));
  const tx = await beginTestTransaction();
  await appendEventChange(tx, { eventId, type: "photo.published", photoId });
  await delay(50);
  expect(hints).toEqual([]);
  await tx.commit();
  await eventually(() => expect(hints).toEqual([{ eventId, sequence: "1" }]));
  unsubscribe();
});

it("shares one event read loop across 300 subscribers", async () => {
  const hub = createTestHub({ safetyPollMs: 4000 });
  const controllers = Array.from({ length: 300 }, () => new AbortController());
  const streams = controllers.map((controller) => hub.stream({
    eventId, eventSlug: slug, afterSequence: "0", signal: controller.signal,
  }));
  notifier.emit({ eventId, sequence: "1" });
  await Promise.all(streams.map((stream) => expectNextChange(stream, "1")));
  expect(changeReader).toHaveBeenCalledTimes(1);
  expect(hub.activeEventLoopCount()).toBe(1);
  controllers.forEach((controller) => controller.abort());
});

it("fills a missed notification from the event-level safety poll", async () => {
  const controller = new AbortController();
  const stream = hub.stream({
    eventId, eventSlug: slug, afterSequence: "4", signal: controller.signal,
  });
  await insertChangeWithoutTestNotification({ eventId, sequence: 5n });
  clock.advanceBy(4000);
  await expect(expectNextChange(stream, "5")).resolves.toBeDefined();
  controller.abort();
});

it("writes event id/data frames and id-less 25-second heartbeats", async () => {
  const response = await requestSse(`/api/public/events/${slug}/stream?afterSequence=7`);
  await publishPhotoWithChange(eventId);
  expect(await response.readFrame()).toMatch(/^id: 8\nevent: photo\.published\ndata: /);
  clock.advanceBy(25000);
  expect(await response.readFrame()).toMatch(/^: heartbeat /);
  expect(await response.readFrame()).not.toContain("id:");
});
```

Replace the previous latest-version assertion in `packages/db/tests/integration/migrations.test.ts` with:

```ts
it("applies the public change notification migration and requires it at startup", async () => {
  await runMigrations(pool);
  const rows = await pool.query(
    "select version from app_schema_migrations order by version",
  );
  expect(rows.rows.map((row) => row.version)).toEqual([
    "0001_core",
    "0002_admin",
    "0003_storage",
    "0004_events",
    "0005_upload_pipeline",
    "0006_public_gallery",
    "0007_public_change_notify",
  ]);
  expect(REQUIRED_SCHEMA_VERSION).toBe("0007_public_change_notify");
});
```

- [ ] **Step 2: Run SSE tests and confirm LISTEN/hub/route are absent**

Run:

```bash
pnpm vitest run tests/integration/public-sse.test.ts
pnpm test:integration -- packages/db/tests/integration/migrations.test.ts
```

Expected: FAIL because migration `0007_public_change_notify.sql`, the updated startup schema gate, notification trigger, listener, hub, and stream route have not been implemented.

- [ ] **Step 3: Add a transaction-aware notification and per-event fan-out hub**

Add the following trigger in new migration `0007_public_change_notify.sql`; PostgreSQL delivers `pg_notify` only after the inserting transaction commits:

```sql
CREATE OR REPLACE FUNCTION notify_public_event_change() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify(
    'public_event_change',
    json_build_object('eventId', NEW.event_id, 'sequence', NEW.sequence::text)::text
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER event_change_public_notify
AFTER INSERT ON event_change_log
FOR EACH ROW EXECUTE FUNCTION notify_public_event_change();
```

Expose these exact runtime boundaries:

```ts
export interface EventChangeHint { eventId: string; sequence: string }

export interface EventChangeListener {
  subscribe(handler: (hint: EventChangeHint) => void): () => void;
  close(): Promise<void>;
}

export interface PublicChangeStreamInput {
  eventId: string;
  eventSlug: string;
  afterSequence: string;
  signal: AbortSignal;
}

export class PublicChangeHub {
  stream(input: PublicChangeStreamInput): AsyncIterable<PublicEventChange | { type: "heartbeat"; at: string }>;
}
```

Add locked `pg@8.23.0` runtime and `@types/pg@8.21.0` development dependencies directly to `@team-photo/web` in this task; pnpm's strict dependency graph must not rely on the DB package's transitive types. Build one dedicated `pg.Client` from the server-only `DATABASE_URL` inside the composition root, expose it only through the `EventChangeListener` boundary above, register one shutdown hook that closes it, validate every notification payload, and reconnect with bounded exponential delay. The hub owns one live tail loop per event, not per browser. Each subscriber first replays from its own `afterSequence` through Task 4 until caught up to an atomic tail watermark, then joins the shared tail without a gap; the event loop tracks a bounded sequence buffer and per-subscriber cursor. It wakes on notification and also reads every 4,000 ms so lost notifications still meet the five-second delivery budget. Add heterogeneous-cursor and late-subscriber tests. Cache no signed projection beyond its returned expiry. Remove an event loop when its final subscriber disconnects.

The route selects the larger valid value of query `afterSequence` and `Last-Event-ID`, rejects malformed values with `400`, and returns a cancel-aware `ReadableStream`. Encode changes exactly as `id: <sequence>`, `event: <type>`, `data: <one-line JSON>`, blank line; encode heartbeat as an id-less comment. Set:

```ts
{
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  "Connection": "keep-alive",
  "X-Accel-Buffering": "no",
}
```

Configure `infra/nginx/photo-live.conf` for the stream location with `proxy_buffering off`, `proxy_cache off`, `gzip off`, and `proxy_read_timeout 75s`.

In the same change, set `REQUIRED_SCHEMA_VERSION = "0007_public_change_notify"` in `apps/web/src/server/composition.ts` and update the exact migration-order assertion above. The migration, startup compatibility gate, migration test, and first Nginx configuration must land together.

- [ ] **Step 4: Run SSE integration tests including cancellation and reconnect**

Run:

```bash
pnpm vitest run tests/integration/public-sse.test.ts
pnpm test:integration -- packages/db/tests/integration/migrations.test.ts
pnpm db:migrate:test
pnpm test:integration
pnpm typecheck
docker run --rm -v "$PWD/infra/nginx/photo-live.conf:/etc/nginx/nginx.conf:ro" nginx:1.29.1-alpine@sha256:42a516af16b852e33b7682d5ef8acbd5d13fe08fecadc7ed98605ba5e3b26ab8 nginx -t
```

Expected: tests PASS; applied versions end at `0007_public_change_notify`, startup requires that same version, 300 test subscribers use one event loop, a disconnected final client releases timers/listeners, a missed notification appears by the 4-second safety poll, and the immutable Nginx image validates the configuration. If that digest is intentionally upgraded, record and review the new manifest digest in the same commit; a tag-only release gate is forbidden.

- [ ] **Step 5: Commit the live server path**

```bash
git add packages/db/migrations/0007_public_change_notify.sql packages/db/src/schema/event-change-log.ts apps/web/package.json pnpm-lock.yaml apps/web/src/server/composition.ts apps/web/src/server/public/event-change-listener.ts apps/web/src/server/public/public-change-hub.ts apps/web/src/app/api/public/events/[slug]/stream/route.ts infra/nginx/photo-live.conf packages/db/tests/integration/migrations.test.ts tests/integration/public-sse.test.ts
git commit -m "feat: stream sequenced public photo changes"
```

### Task 6: Implement Deterministic Gap-Free Justified Rows

**Files:**
- Create: `apps/web/src/features/public-gallery/justified-rows.ts`
- Test: `tests/unit/justified-rows.test.ts`

**Interfaces:**
- Consumes: `PublicPhotoDto.width`, `PublicPhotoDto.height`, event status, and the responsive constants in Global Constraints.
- Produces: `AspectItem`, `JustifiedLayoutOptions`, `JustifiedItem`, `JustifiedRow`, `JustifiedLayout`, `galleryMetricsForWidth()`, and `layoutJustifiedRows()` for Task 7's virtual wall.

- [ ] **Step 1: Write failing example and property tests for row geometry**

```ts
import { describe, expect, it } from "vitest";
import { galleryMetricsForWidth, layoutJustifiedRows } from "@/features/public-gallery/justified-rows";

const items = (ratios: number[]) => ratios.map((ratio, index) => ({
  id: `p${index}`,
  width: Math.round(ratio * 1000),
  height: 1000,
}));

it.each([
  [767, { targetRowHeight: 140, gap: 6 }],
  [768, { targetRowHeight: 220, gap: 10 }],
] as const)("selects metrics at width %i", (width, expected) => {
  expect(galleryMetricsForWidth(width)).toEqual(expected);
});

it("fills every complete row to within gap plus one pixel", () => {
  const layout = layoutJustifiedRows(items([1.5, 0.75, 2, 1, 1.33, 0.6, 1.8]), {
    containerWidth: 1180,
    targetRowHeight: 220,
    gap: 10,
    mode: "ended",
    endOfData: true,
  });
  for (const row of layout.rows.filter((candidate) => candidate.justified)) {
    const occupied = row.items.reduce((sum, item) => sum + item.width, 0)
      + (row.items.length - 1) * 10;
    expect(Math.abs(1180 - occupied)).toBeLessThanOrEqual(11);
  }
  expect(layout.rows.flatMap((row) => row.items.map((item) => item.id)))
    .toEqual(items([1.5, 0.75, 2, 1, 1.33, 0.6, 1.8]).map((item) => item.id));
});

it("retains a live partial row below 70 percent target-height coverage", () => {
  const input = items([1, 1]);
  expect(layoutJustifiedRows(input, {
    containerWidth: 1000, targetRowHeight: 220, gap: 10, mode: "live", endOfData: true,
  })).toMatchObject({ rows: [], pending: input });
});

it("shows an ended final row left-aligned at intrinsic target height", () => {
  const layout = layoutJustifiedRows(items([1, 1]), {
    containerWidth: 1000, targetRowHeight: 220, gap: 10, mode: "ended", endOfData: true,
  });
  expect(layout.rows[0].justified).toBe(false);
  expect(layout.rows[0].items.map((item) => item.width)).toEqual([220, 220]);
  expect(layout.rows[0].items.at(-1)!.x + 220).toBeLessThan(1000);
});

it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
  "rejects invalid dimensions %s without creating NaN geometry",
  (width) => {
    expect(() => layoutJustifiedRows([{ id: "bad", width, height: 10 }], {
      containerWidth: 1000, targetRowHeight: 220, gap: 10, mode: "ended", endOfData: true,
    })).toThrowError("INVALID_PHOTO_DIMENSIONS");
  },
);
```

- [ ] **Step 2: Run the geometry suite and verify the module is missing**

Run:

```bash
pnpm vitest run tests/unit/justified-rows.test.ts
```

Expected: FAIL because `justified-rows.ts` does not exist.

- [ ] **Step 3: Implement row grouping with largest-remainder pixel allocation**

```ts
export interface JustifiedLayoutOptions {
  containerWidth: number;
  targetRowHeight: number;
  gap: number;
  mode: "live" | "ended" | "archived";
  endOfData: boolean;
}

export interface JustifiedItem {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  sourceIndex: number;
}

export interface JustifiedRow {
  key: string;
  y: number;
  height: number;
  justified: boolean;
  items: readonly JustifiedItem[];
}

export function galleryMetricsForWidth(width: number): { targetRowHeight: 140 | 220; gap: 6 | 10 };
export function layoutJustifiedRows(
  items: readonly AspectItem[],
  options: JustifiedLayoutOptions,
): { rows: readonly JustifiedRow[]; pending: readonly AspectItem[]; totalHeight: number };
```

Append ratios in source order until `sum(ratio) * targetRowHeight + gaps >= containerWidth`. For a complete row calculate `rawHeight = (containerWidth - gaps) / sum(ratio)`. Convert each raw width to integer CSS pixels by flooring, then distribute remaining pixels one at a time to the largest fractional remainders with `sourceIndex` as the deterministic tie-break. This makes every complete row occupy exactly the container width; the `gap + 1 px` acceptance bound then remains true even under browser rounding.

For the end-of-data partial row calculate `coverage = sum(ratio) * targetRowHeight / (containerWidth - gaps)`. In `live` mode return it in `pending` while coverage is below `0.7`; otherwise render it left-aligned at `targetRowHeight` and do not upscale it to the container. `ended` and `archived` always render the final partial row. When `endOfData` is false, keep the incomplete row pending so the next cursor page can complete it. Reject non-finite/non-positive container or photo dimensions rather than silently emitting unstable positions.

- [ ] **Step 4: Run deterministic, randomized, and type tests**

Run:

```bash
pnpm vitest run tests/unit/justified-rows.test.ts --reporter=verbose
pnpm typecheck
```

Expected: PASS for fixed fixtures plus 1,000 seeded randomized ratio/container cases; item IDs remain in input order, all coordinates are finite/non-negative, justified rows exactly fill the integer container, and partial rows never stretch.

- [ ] **Step 5: Commit the pure layout engine**

```bash
git add apps/web/src/features/public-gallery/justified-rows.ts tests/unit/justified-rows.test.ts
git commit -m "feat: add justified gallery layout"
```

### Task 7: Add Bounded Row Virtualization, Mounted-Thumb Refresh, and Sequenced Live Reconciliation

**Files:**
- Create: `apps/web/src/features/public-gallery/row-virtualizer.ts`
- Create: `apps/web/src/features/public-gallery/live-reducer.ts`
- Create: `apps/web/src/features/public-gallery/public-asset-refresh.ts`
- Create: `apps/web/src/features/public-gallery/use-live-gallery.ts`
- Create: `apps/web/src/features/public-gallery/VirtualizedPhotoWall.tsx`
- Create: `apps/web/src/features/public-gallery/VirtualizedPhotoWall.module.css`
- Modify: `apps/web/src/features/public-gallery/PublicGalleryPage.tsx`
- Test: `tests/unit/row-virtualizer.test.ts`
- Test: `tests/unit/live-reducer.test.ts`
- Test: `tests/unit/public-asset-refresh.test.ts`
- Test: `apps/web/tests/e2e/public-gallery-live.spec.ts`

**Interfaces:**
- Consumes: Task 3's initial `PublicPhotoPage` and `POST /api/public/events/{slug}/photo-assets`, Task 4's JSON endpoint/contracts, Task 5's SSE frames, and Task 6's row geometry.
- Produces: `computeVirtualRowWindow()`, `liveGalleryReducer()`, `applyPublicThumbRefresh()`, `selectDueMountedThumbIds()`, `publicAssetRetryDelayMs()`, `createPublicAssetRefreshController()`, `useLiveGallery()`, `VirtualizedPhotoWall`, scroll-anchor compensation, mounted/overscan thumb renewal, cursor pagination, SSE reconnect, and the required JSON polling fallback.

- [ ] **Step 1: Write failing virtual-window, mounted-asset, reducer, and transport-fallback tests**

```ts
it("caps mounted photos at 80 while retaining the row nearest the viewport", () => {
  const rows = makeRows([24, 24, 24, 24, 24]);
  const window = computeVirtualRowWindow({
    rows, scrollTop: rows[2].y, viewportHeight: 900, overscanPx: 700,
    maxMountedPhotos: 80, pinnedPhotoId: null,
  });
  expect(window.rows.flatMap((row) => row.items)).toHaveLength(72);
  expect(window.rows.some((row) => row.key === rows[2].key)).toBe(true);
});

it("keeps one pinned origin row without exceeding the cap", () => {
  const rows = makeRows([20, 20, 20, 20, 20]);
  const window = computeVirtualRowWindow({
    rows, scrollTop: rows[4].y, viewportHeight: 300, overscanPx: 0,
    maxMountedPhotos: 80, pinnedPhotoId: rows[0].items[0].id,
  });
  expect(window.rows.flatMap((row) => row.items).some((item) => item.id === rows[0].items[0].id)).toBe(true);
  expect(window.rows.flatMap((row) => row.items).length).toBeLessThanOrEqual(80);
});
```

```ts
it("selects only due mounted/overscan thumbs and never scans the 10k collection", () => {
  const all = Array.from({ length: 10_000 }, (_, index) => photoWithThumbExpiry(
    `p${index}`,
    index < 80 ? "2026-08-12T12:00:29.000Z" : "2026-08-12T12:05:00.000Z",
  ));
  const mounted = all.slice(0, 80);
  const due = selectDueMountedThumbIds({
    mountedPhotos: mounted,
    nowMs: Date.parse("2026-08-12T12:00:00.000Z"),
    inFlightPhotoIds: new Set(["p0"]),
    retryAtByPhotoId: new Map([["p1", Date.parse("2026-08-12T12:00:01.000Z")]]),
  });
  expect(due).toEqual(mounted.slice(2).map((photo) => photo.id));
  expect(due).toHaveLength(78);
  expect(due).not.toContain("p9999");
  expect(Array.from({ length: 6 }, (_, index) => publicAssetRetryDelayMs(index + 1)))
    .toEqual([1_000, 2_000, 5_000, 10_000, 30_000, 30_000]);
});

it("deduplicates an in-flight batch and retries failures with bounded backoff", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-12T12:00:00.000Z"));
  const first = deferred<PublicPhotoAssetRefreshResult>();
  const fetchBatch = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue({
    assets: [{ photoId: "p1", thumb: signedThumb("2026-08-12T12:09:32.000Z") }],
    notVisiblePhotoIds: [],
  });
  const controller = createPublicAssetRefreshController({ eventSlug: "live-event", fetchBatch, applyResult: vi.fn() });
  controller.updateMountedPhotos([photoWithThumbExpiry("p1", "2026-08-12T12:05:00.000Z")]);
  await vi.advanceTimersByTimeAsync(270_000);
  controller.updateMountedPhotos([photoWithThumbExpiry("p1", "2026-08-12T12:05:00.000Z")]);
  expect(fetchBatch).toHaveBeenCalledTimes(1);

  first.reject(new Error("temporary signer failure"));
  await vi.advanceTimersByTimeAsync(999);
  expect(fetchBatch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchBatch).toHaveBeenCalledTimes(2);
  controller.dispose();
});
```

```ts
it("applies sequenced upserts and tombstones idempotently", () => {
  const state = initialLiveState([photo("p1")], "4");
  const once = liveGalleryReducer(state, change("5", "photo.published", photo("p2")));
  const duplicate = liveGalleryReducer(once, change("5", "photo.published", photo("p2")));
  const removed = liveGalleryReducer(duplicate, tombstone("6", "photo.hidden", "p1"));
  expect(duplicate).toBe(once);
  expect(removed.photos.map((item) => item.id)).toEqual(["p2"]);
  expect(removed.lastSequence).toBe("6");
});

it("does not advance across a sequence gap", () => {
  const state = initialLiveState([], "4");
  const result = liveGalleryReducer(state, tombstone("6", "photo.hidden", "p1"));
  expect(result).toMatchObject({ lastSequence: "4", needsReplay: true });
});
```

```ts
test("polls changes after SSE is unusable for 30 seconds and returns to SSE", async ({ page }) => {
  const clock = await installBrowserClock(page);
  await page.route("**/stream**", (route) => route.abort("connectionfailed"));
  await page.goto(`/a/${liveEvent.slug}`);
  await clock.fastForward("29s");
  expect(await countRequests(page, "/changes")).toBe(0);
  await clock.fastForward("1s");
  await expect.poll(() => countRequests(page, "/changes")).toBe(1);
  await clock.fastForward("15s");
  await expect.poll(() => countRequests(page, "/changes")).toBe(2);
  await page.unroute("**/stream**");
  await expect.poll(() => activeEventSourceCount(page)).toBe(1);
});

test("refreshes only mounted and overscan thumbs before expiry, then refreshes a newly mounted row", async ({ page }) => {
  const browserClock = await installBrowserClock(page);
  const refreshBatches: string[][] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith(`/events/${liveEvent.slug}/photo-assets`)) {
      refreshBatches.push((request.postDataJSON() as { photoIds: string[] }).photoIds);
    }
  });
  await page.goto(`/a/${liveEvent.slug}`);
  const initialMounted = new Set(await page.locator("[data-photo-id]").evaluateAll(
    (nodes) => nodes.map((node) => node.getAttribute("data-photo-id")!),
  ));
  const farPhotoId = liveEvent.photoIds.at(-1)!;
  expect(initialMounted.has(farPhotoId)).toBe(false);

  serverClock.advanceBy(271_000);
  await browserClock.fastForward("4m31s");
  await expect.poll(() => refreshBatches.length).toBeGreaterThan(0);
  expect(refreshBatches.every((ids) => ids.length <= 80 && ids.every((id) => initialMounted.has(id)))).toBe(true);
  expect(refreshBatches.flat()).not.toContain(farPhotoId);

  await scrollGalleryToPhoto(page, farPhotoId);
  await expect.poll(() => refreshBatches.some((ids) => ids.includes(farPhotoId))).toBe(true);
  await expect(page.locator(`[data-photo-id="${farPhotoId}"] img`)).toHaveAttribute("src", /expires=/i);
});

test("handles named SSE events and live to ended to archived without reload", async ({ page }) => {
  await page.goto(`/a/${liveEvent.slug}`);
  await emitNamedSse("photo.published", change("5", "photo.published", photo("p5")));
  await expect(page.locator('[data-photo-id="p5"]')).toBeVisible();
  await transitionEvent(liveEvent.id, "ended");
  await advanceMetadataRefresh(page, "15s");
  await expect(page.locator('[data-gallery-mode="ended"] [data-partial-row]')).toBeVisible();
  await transitionEvent(liveEvent.id, "archived");
  await advanceMetadataRefresh(page, "15s");
  await expect(page.locator('[data-gallery-mode="archived"]')).toBeVisible();
  await expect.poll(() => activeEventSourceCount(page)).toBe(0);
  expect(await activeLiveTimerCount(page)).toBe(0);
  await transitionEvent(liveEvent.id, "ended", { actor: owner });
  await advanceMetadataRefresh(page, "15s");
  await expect.poll(() => activeEventSourceCount(page)).toBe(1);
  await transitionEvent(liveEvent.id, "live");
  await advanceMetadataRefresh(page, "15s");
  await expect(page.locator('[data-gallery-mode="live"]')).toBeVisible();
  await expect(page.locator('[data-pending-partial-row]')).toHaveCount(1);
});
```

- [ ] **Step 2: Run unit and browser tests and verify missing virtualization/live modules**

Run:

```bash
pnpm vitest run tests/unit/row-virtualizer.test.ts tests/unit/live-reducer.test.ts tests/unit/public-asset-refresh.test.ts
pnpm playwright test apps/web/tests/e2e/public-gallery-live.spec.ts --project=desktop-chrome
```

Expected: FAIL because the virtualizer, asset-refresh controller, reducer, wall, and live hook do not exist.

- [ ] **Step 3: Implement row-bounded mounting, mounted-thumb renewal, cursor loading, and gap-safe transport state**

```ts
export interface VirtualRowWindowInput {
  rows: readonly JustifiedRow[];
  scrollTop: number;
  viewportHeight: number;
  overscanPx: number;
  maxMountedPhotos: 80;
  pinnedPhotoId: string | null;
}

export function computeVirtualRowWindow(input: VirtualRowWindowInput): {
  rows: readonly JustifiedRow[];
  paddingTop: number;
  paddingBottom: number;
};

export interface LiveGalleryState {
  photos: readonly PublicPhotoDto[];
  lastSequence: string;
  needsReplay: boolean;
  selectedPhotoId: string | null;
}

export function liveGalleryReducer(state: LiveGalleryState, change: PublicEventChange): LiveGalleryState;
export function applyPublicThumbRefresh(
  state: LiveGalleryState,
  result: PublicPhotoAssetRefreshResult,
): LiveGalleryState;

export interface PublicAssetRefreshController {
  updateMountedPhotos(photos: readonly PublicPhotoDto[]): void;
  dispose(): void;
}

export function selectDueMountedThumbIds(input: {
  mountedPhotos: readonly PublicPhotoDto[];
  nowMs: number;
  inFlightPhotoIds: ReadonlySet<string>;
  retryAtByPhotoId: ReadonlyMap<string, number>;
}): readonly string[];
export function publicAssetRetryDelayMs(failedAttempt: number): number;

export function createPublicAssetRefreshController(deps: {
  eventSlug: string;
  fetchBatch(input: { eventSlug: string; photoIds: readonly string[]; signal: AbortSignal }): Promise<PublicPhotoAssetRefreshResult>;
  applyResult(result: PublicPhotoAssetRefreshResult): void;
  now?: () => number;
}): PublicAssetRefreshController;
```

Binary-search row `y/height` bounds, add 700 px overscan on each side, then trim the farther edge until the sum of whole-row item counts is at most 80. If Task 8 has pinned an origin photo, include its row first and spend the remaining budget nearest the viewport; never split a row. Render only the selected rows between fixed-height top/bottom spacers. Use `ResizeObserver` to recalculate Task 6 geometry and preserve the first visible photo ID plus its prior viewport offset across width changes.

`useLiveGallery()` owns one transport `AbortController`, one `EventSource`, reconnect timer, polling timer, metadata-refresh timer, `IntersectionObserver` sentinel, and the separate bounded asset-refresh controller below. It passes the reducer's decimal `lastSequence` on every connection/request. Register `addEventListener` handlers for each named SSE event (`photo.published`, `photo.hidden`, `photo.restored`, `photo.trashed`); do not rely on `onmessage`, which does not receive named events. Compare sequence strings via `BigInt`; ignore `<= lastSequence`. If the next value is not exactly `lastSequence + 1`, set `needsReplay`, pause event application, and drain `/changes` pages before continuing. Upserts deduplicate by photo ID then sort `publishedAt DESC, id DESC`; tombstones remove photos whether mounted or not. Measure the first visible row before a top insertion and add the post-layout height delta to `scrollTop` so the viewport anchor does not jump.

`VirtualizedPhotoWall` reports the exact photo DTOs in the current whole-row virtual window—viewport, 700 px overscan, and any pinned origin row—to one `PublicAssetRefreshController`; this input is already bounded to 80 and the controller never receives or walks all loaded/10,000 photos. Schedule each mounted thumb at `Date.parse(thumb.expiresAt) - 30_000`, or immediately when already inside that window. `selectDueMountedThumbIds()` preserves mounted order, excludes IDs already in flight or before their retry time, and caps every POST at 80. One batch owns one `AbortController` and an in-flight ID set, so scope recomputation or repeated timers cannot duplicate a request. Require the response's `assets` and `notVisiblePhotoIds` to be disjoint, duplicate-free, and an exact partition of requested IDs; otherwise treat it as a retryable protocol failure without applying a partial response.

On success, `applyPublicThumbRefresh()` replaces only each matching DTO's `thumb`, removes `notVisiblePhotoIds` conservatively, closes the viewer if its selected photo became non-public, preserves ordering/`lastSequence`, clears failure state, and schedules from the returned `expiresAt`. On network, 5xx, or signing failure, retain the existing URL and retry the affected mounted IDs after exact delays `1_000, 2_000, 5_000, 10_000, 30_000` ms, capped at 30 seconds; IDs that leave the mounted/overscan scope are neither retried nor refreshed until mounted again. `dispose()` clears the timer and aborts the batch. A successful scope change must never trigger display or download signing.

Use SSE immediately for `live`/`ended`; after 30,000 ms without an open usable stream, start `/changes` polling, repeat every 15,000 ms, and continue exponential SSE reconnect attempts capped at 15 seconds. Independently revalidate the small public event metadata projection every 15 seconds while the page is open. On `live→ended`, immediately flush the retained partial row using ended rules; on `ended→live`, recompute with live rules and retain any sub-70% final row as pending. On `ended→archived`, close SSE/polling and retain static cursor pagination; on owner-driven `archived→ended`, start from the last committed sequence, replay JSON to the current watermark, and reopen one SSE connection without duplicating photos. Stop fallback polling after a successful SSE open plus replay. `archived` pages use cursor pagination only while they remain archived. Disconnect every timer/observer/stream on unmount.

`VirtualizedPhotoWall` renders semantic buttons with accurate intrinsic `width`/`height`, thumbnail `srcset`, `loading="lazy"` outside the first viewport, and a stable `data-photo-id`. Display assets are not requested by wall markup. Wire `fetchBatch` to `POST /api/public/events/{slug}/photo-assets` with JSON content type and the controller's signal; never place photo IDs in a query string or structured log.

- [ ] **Step 4: Run live, asset-expiry, node-cap, cursor, and cleanup tests**

Run:

```bash
pnpm vitest run tests/unit/row-virtualizer.test.ts tests/unit/live-reducer.test.ts tests/unit/public-asset-refresh.test.ts
pnpm playwright test apps/web/tests/e2e/public-gallery-live.spec.ts --project=desktop-chrome
pnpm typecheck
pnpm lint
```

Expected: PASS; 10,000 seeded DTOs mount at most 80 photo buttons; only mounted/overscan thumbs are re-signed within 30 seconds of expiry, one in-flight batch is deduplicated, failures back off, and a photo first mounted after five minutes receives a fresh URL; repeat/out-of-order frames do not duplicate or resurrect photos; named SSE events reach their registered handlers; pagination completes rows across boundaries; polling starts at 30 seconds and repeats at 15 seconds; live→ended flushes the partial row, ended→live reapplies the 70% rule, ended→archived closes realtime resources, archived→ended replays and reconnects once, and unmount leaves no connection, timer, observer, or asset-refresh request.

- [ ] **Step 5: Commit the virtual live wall**

```bash
git add apps/web/src/features/public-gallery/row-virtualizer.ts apps/web/src/features/public-gallery/live-reducer.ts apps/web/src/features/public-gallery/public-asset-refresh.ts apps/web/src/features/public-gallery/use-live-gallery.ts apps/web/src/features/public-gallery/VirtualizedPhotoWall.tsx apps/web/src/features/public-gallery/VirtualizedPhotoWall.module.css apps/web/src/features/public-gallery/PublicGalleryPage.tsx tests/unit/row-virtualizer.test.ts tests/unit/live-reducer.test.ts tests/unit/public-asset-refresh.test.ts apps/web/tests/e2e/public-gallery-live.spec.ts
git commit -m "feat: virtualize refresh and reconcile live gallery"
```

### Task 8: Build Deep Links and the Accessible C Depth-Lens Viewer

**Files:**
- Create: `apps/web/src/features/public-gallery/viewer-machine.ts`
- Create: `apps/web/src/features/public-gallery/depth-targets.ts`
- Create: `apps/web/src/features/public-gallery/DepthViewer.tsx`
- Create: `apps/web/src/features/public-gallery/DepthViewer.module.css`
- Modify: `apps/web/src/features/public-gallery/VirtualizedPhotoWall.tsx`
- Modify: `apps/web/src/features/public-gallery/PublicGalleryPage.tsx`
- Create: `apps/web/src/app/a/[eventSlug]/photo/[photoId]/page.tsx`
- Test: `tests/unit/viewer-machine.test.ts`
- Test: `apps/web/tests/e2e/public-gallery-viewer.spec.ts`

**Interfaces:**
- Consumes: Task 3's `getPublicPhotoDetail()`/download service and feature flags; Task 7's mounted-photo registry, selected-photo pinning, live tombstones, and ordered photo model.
- Produces: `viewerReducer()`, `selectDepthTargets()`, `DepthViewer`, canonical `/a/{slug}/photo/{photoId}` routing, keyboard/touch/autoplay navigation, origin-return animation, and reduced-motion behavior.

- [ ] **Step 1: Write failing state, peer-bound, deep-link, and motion tests**

```ts
it("closes when the selected photo receives a tombstone", () => {
  const open = viewerReducer(initialViewerState, { type: "OPEN", photoId: "p2", originRect: rect() });
  expect(viewerReducer(open, { type: "PHOTO_REMOVED", photoId: "p2" })).toMatchObject({ phase: "closed" });
});

it("never selects more than 40 mounted depth peers", () => {
  const mounted = Array.from({ length: 80 }, (_, index) => ({ id: `p${index}`, distance: index }));
  expect(selectDepthTargets(mounted, "p0")).toHaveLength(40);
  expect(selectDepthTargets(mounted, "p0").some((item) => item.id === "p0")).toBe(false);
});
```

```ts
test("server deep link is a viewer and hidden links are immediately 404", async ({ page }) => {
  await page.goto(`/a/${event.slug}/photo/${published.id}`);
  await expect(page.getByRole("dialog", { name: `照片 ${published.displayNumber}` })).toBeVisible();
  await hidePhotoWithChange(published.id);
  const hiddenResponse = await page.request.get(`/a/${event.slug}/photo/${published.id}`);
  expect(hiddenResponse.status()).toBe(404);
});

test("reduced motion uses opacity only for 120 ms", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/a/${event.slug}`);
  await page.locator(`[data-photo-id="${published.id}"]`).click();
  const styles = await viewerTransitionStyles(page);
  expect(styles.duration).toBe("0.12s");
  expect(styles.properties).toEqual(["opacity"]);
  expect(await countElementsWithAnimatedTransformOrBlur(page)).toBe(0);
});

test("touch view has no hover depth state", async ({ page }) => {
  await page.goto(`/a/${event.slug}`);
  await page.locator(`[data-photo-id="${published.id}"]`).hover();
  expect(await photoHoverTransform(page, published.id)).toBe("none");
});
```

- [ ] **Step 2: Run state/E2E tests and verify viewer/deep-link failures**

Run:

```bash
pnpm vitest run tests/unit/viewer-machine.test.ts
pnpm playwright test apps/web/tests/e2e/public-gallery-viewer.spec.ts --project=desktop-chrome --project=mobile-safari
```

Expected: FAIL because viewer state, deep-link page, dialog, and motion styles do not exist.

- [ ] **Step 3: Implement a finite viewer state and fixed-overlay depth choreography**

```ts
export type ViewerState =
  | { phase: "closed" }
  | { phase: "opening" | "open" | "closing"; photoId: string; originRect: DOMRectReadOnly | null; autoplay: boolean };

export type ViewerEvent =
  | { type: "OPEN"; photoId: string; originRect: DOMRectReadOnly | null }
  | { type: "OPENED" }
  | { type: "NEXT" | "PREVIOUS" | "CLOSE" | "CLOSED" | "AUTOPLAY_TICK" }
  | { type: "SET_AUTOPLAY"; enabled: boolean }
  | { type: "PHOTO_REMOVED"; photoId: string };

export function viewerReducer(state: ViewerState, event: ViewerEvent): ViewerState;
export function selectDepthTargets(
  mounted: readonly { id: string; distance: number }[],
  selectedPhotoId: string,
): readonly { id: string; distance: number }[];
```

Open from the clicked element's `getBoundingClientRect()` into a fixed dialog overlay. Use CSS custom properties for the inverse FLIP transform, then animate only `transform` and `opacity` for 360 ms with one documented spring-like cubic Bézier. Apply `scale(0.94) brightness(55%) blur(2px)` only to the nearest 40 mounted peers from `selectDepthTargets`; do not touch unmounted nodes. Desktop `@media (hover: hover) and (pointer: fine)` hover is at most `perspective(...) rotateX(2deg) rotateY(2deg) scale(1.015)` with a 160 ms transform/shadow transition.

Set `role="dialog"`, `aria-modal="true"`, an accessible photo label, focus the close control, trap focus, restore focus to the origin when still mounted, and restore the page's prior overflow. Support Escape, ArrowLeft/ArrowRight, swipe threshold 48 px with velocity/direction agreement, close, and information. Only render autoplay and download controls when their flags are enabled; autoplay uses the event's 2/5/10/15-second interval and stops on close, tab hidden, tombstone, or manual navigation. Fetch `getPublicPhotoDetail()` upon every open and next/previous transition so the display signature is newly visibility-checked and never relies on the list DTO's potentially expired URL; abort the previous detail request when navigation changes. Call the download POST only on an explicit click.

On open, `history.pushState` the canonical photo URL; next/previous uses `replaceState`; close returns to `/a/{slug}` without reloading. Popstate opens/closes the matching state. The deep-link server page calls `getPublicPhotoDetail()` before rendering the gallery shell plus initially open viewer, so invisible event/photo states are server `404` and receive no neighbor data or signature.

Under reduced motion, branch before measuring/applying FLIP: use exactly 120 ms opacity, omit peer effects, and ensure computed transition properties contain neither transform nor filter. If the selected photo is tombstoned, stop autoplay, close without origin animation, remove it from history state, and never request a refreshed display/download URL.

- [ ] **Step 4: Run full viewer navigation, accessibility, and motion tests**

Run:

```bash
pnpm vitest run tests/unit/viewer-machine.test.ts
pnpm playwright test apps/web/tests/e2e/public-gallery-viewer.spec.ts --project=desktop-chrome --project=mobile-safari --project=android-chrome
pnpm typecheck
pnpm lint
```

Expected: PASS; keyboard/swipe/history navigation works; focus is trapped/restored; hidden deep links return immediate `404`; normal opening affects at most 40 peers; reduced motion has only a 120 ms opacity transition; disabled download/autoplay controls and network calls are absent.

- [ ] **Step 5: Commit the depth viewer and deep links**

```bash
git add apps/web/src/features/public-gallery/viewer-machine.ts apps/web/src/features/public-gallery/depth-targets.ts apps/web/src/features/public-gallery/DepthViewer.tsx apps/web/src/features/public-gallery/DepthViewer.module.css apps/web/src/features/public-gallery/VirtualizedPhotoWall.tsx apps/web/src/features/public-gallery/PublicGalleryPage.tsx apps/web/src/app/a/[eventSlug]/photo/[photoId]/page.tsx tests/unit/viewer-machine.test.ts apps/web/tests/e2e/public-gallery-viewer.spec.ts
git commit -m "feat: add public depth-lens viewer"
```

### Task 9: Enforce Cross-Browser, Visual, Live, and Performance Acceptance Gates

**Files:**
- Create: `scripts/seed/public-gallery-perf.ts`
- Create: `tests/perf/public-gallery-api.k6.ts`
- Create: `tests/perf/public-gallery-browser.mjs`
- Create: `tests/perf/public-gallery-sse.mjs`
- Create: `apps/web/tests/e2e/public-gallery-visual.spec.ts`
- Test: `apps/web/tests/e2e/public-gallery.spec.ts`
- Test: `apps/web/tests/e2e/public-gallery-live.spec.ts`
- Test: `apps/web/tests/e2e/public-gallery-viewer.spec.ts`
- Modify: `package.json`
- Modify: `pnpm-lock.yaml`

**Interfaces:**
- Consumes: every route/component from Tasks 1–8 and the foundation plan's baseline-host metadata/report artifact convention.
- Produces: deterministic 10,000-photo data, `pnpm perf:public-gallery`, a Node 22 Fetch/ReadableStream `pnpm perf:public-gallery:sse` runner, responsive snapshots, and machine-readable browser/SSE acceptance reports that fail CI when any public-gallery threshold is exceeded.

- [ ] **Step 1: Write failing performance assertions and complete user-journey tests**

```ts
// tests/perf/public-gallery-api.k6.ts
export const options = {
  scenarios: {
    list: { executor: "constant-vus", vus: 40, duration: "90s", exec: "listPages" },
    search: { executor: "constant-vus", vus: 10, duration: "90s", exec: "searchPhotos" },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{name:list}": ["p(95)<500"],
  },
};
```

```ts
test("10k gallery keeps layout, DOM, and viewer work inside budgets", async ({ page }) => {
  await page.goto(`/a/${perfEvent.slug}`);
  await scrollFromTopToBottom(page, { durationMs: 30000 });
  expect(await page.locator("[data-photo-id]").count()).toBeLessThanOrEqual(80);
  expect(await measureLargestNonFinalRowRemainder(page)).toBeLessThanOrEqual(11); // desktop 10 px gap + 1
  await openAndCloseViewerTenTimes(page);
  const metrics = await readBrowserPerformanceMetrics(page);
  expect(metrics.maxMainThreadTaskMs).toBeLessThanOrEqual(100);
  expect(metrics.animationFpsP50).toBeGreaterThanOrEqual(50);
  expect(metrics.maxDepthAffectedPhotos).toBeLessThanOrEqual(40);
});
```

```ts
test("published, hidden, restored, and trashed changes converge within five seconds", async ({ page }) => {
  await page.goto(`/a/${liveEvent.slug}`);
  for (const mutation of liveChangeJourney) {
    const committedAt = Date.now();
    await mutation.commit();
    await expect.poll(() => mutation.visibleState(page), { timeout: 5000 }).toBe(mutation.expectedVisible);
    expect(Date.now() - committedAt).toBeLessThanOrEqual(5000);
  }
});
```

- [ ] **Step 2: Run the new gates and verify missing scripts/reporters fail**

Run:

```bash
pnpm playwright test apps/web/tests/e2e/public-gallery-visual.spec.ts --project=desktop-chrome
pnpm perf:public-gallery
pnpm perf:public-gallery:sse
```

Expected: FAIL because the deterministic seed, CDP collector, k6 API script, Node SSE stream runner, and package scripts do not exist.

- [ ] **Step 3: Implement deterministic fixtures and hard-threshold reporters**

Seed one `live`, one `ended`, one `archived`, and one `draft` event; the live event has exactly 10,000 published photos with a seeded mix of portrait, landscape, panorama, and square dimensions, equal-timestamp groups, all three winning variants, and 1,000 searchable normalized basenames. Print only event slug/IDs—never object credentials or signed URLs.

`tests/perf/public-gallery-browser.mjs` launches production Chromium on the documented baseline host, enables the CDP `Performance` and tracing domains, and writes `artifacts/perf/public-gallery.json`:

```ts
export interface PublicGalleryPerfReport {
  fixturePhotoCount: 10000;
  maxMountedPhotos: number;
  maxDepthAffectedPhotos: number;
  maxMainThreadTaskMs: number;
  animationFpsP50: number;
  maxCompleteRowRemainderPx: number;
  cumulativeLayoutShift: number;
}
```

Exit nonzero unless `maxMountedPhotos <= 80`, `maxDepthAffectedPhotos <= 40`, `maxMainThreadTaskMs <= 100`, `animationFpsP50 >= 50`, and each complete row's remainder is at most its configured `gap + 1`. Record CLS for diagnosis without inventing a new pass threshold absent from the approved specification. Verify ended/archived final rows are left aligned, un-stretched, and source ordered.

`tests/perf/public-gallery-sse.mjs` uses the Node 22 global `fetch`, consumes each `Response.body` through its `ReadableStreamDefaultReader`, and parses frames incrementally rather than waiting for the response to finish:

```js
function parseSseFrame(block) {
  let id = null;
  let event = "message";
  const data = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith(":")) continue;
    const separator = line.indexOf(":");
    const field = separator < 0 ? line : line.slice(0, separator);
    const value = separator < 0 ? "" : line.slice(separator + 1).replace(/^ /, "");
    if (field === "id") id = value;
    if (field === "event") event = value;
    if (field === "data") data.push(value);
  }
  if (id === null && data.length === 0) return null;
  return { id, event, data: JSON.parse(data.join("\n")) };
}

async function consumeSse({ url, lastEventId, signal, onOpen, onFrame }) {
  const response = await fetch(`${url}?afterSequence=${encodeURIComponent(lastEventId)}`, {
    headers: { Accept: "text/event-stream", "Last-Event-ID": lastEventId },
    signal,
  });
  const contentType = response.headers.get("content-type") ?? "";
  if (response.status !== 200 || !contentType.startsWith("text/event-stream") || !response.body) {
    throw new Error(`SSE_OPEN_${response.status}`);
  }
  onOpen();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    if (buffer.length > 262_144) throw new Error("SSE_FRAME_BUFFER_LIMIT");
    for (;;) {
      const boundary = /\r?\n\r?\n/.exec(buffer);
      if (!boundary) break;
      const raw = buffer.slice(0, boundary.index);
      buffer = buffer.slice(boundary.index + boundary[0].length);
      const frame = parseSseFrame(raw);
      if (frame) onFrame(frame, performance.now());
    }
  }
}
```

Open 300 independent clients, await all 300 response headers, and keep their readers active for 120 seconds. Record a per-client `BigInt` last sequence and a set of received sequence/type pairs. Commit `photo.published`, mark and intentionally abort exactly 60 clients, commit `photo.hidden` and `photo.restored` while those clients are offline, reconnect those 60 within one second using both their last sequence query and `Last-Event-ID`, then commit `photo.trashed` through the test-admin mutation harness. The harness returns each committed sequence and commit timestamp; the runner never prints its credential. Fail on an HTTP/content-type error, any *unexpected* stream end before the deadline, malformed/oversized frame, duplicate, non-increasing sequence, missing sequence/type, reconnect gap, or any frame observed more than 5,000 ms after its matching commit. The 60 marked aborts are the only expected early stream terminations. Abort all readers in `finally`, await every reader promise with `Promise.allSettled`, and write `artifacts/perf/public-gallery-sse.json` containing client counts, reconnect counts, per-change maximum latency, duplicate/gap counts, and pass/fail—no cookies, bearer values, signed URLs, or raw frame data.

Add these exact scripts:

```json
{
  "scripts": {
    "perf:public-gallery:seed": "tsx scripts/seed/public-gallery-perf.ts",
    "perf:public-gallery:api": "k6 run tests/perf/public-gallery-api.k6.ts",
    "perf:public-gallery:browser": "node tests/perf/public-gallery-browser.mjs",
    "perf:public-gallery": "pnpm perf:public-gallery:seed && pnpm perf:public-gallery:api && pnpm perf:public-gallery:browser",
    "perf:public-gallery:sse": "node tests/perf/public-gallery-sse.mjs"
  }
}
```

Add and lock any script-runner/CDP package required by these commands in this task. Node 22 supplies `fetch`, `TextDecoder`, `AbortController`, and Web Streams, so the SSE runner must not add EventSource, Undici, or xk6 dependencies. `k6` remains an explicitly checked host/CI binary prerequisite only for `public-gallery-api.k6.ts`; the SSE gate must not invoke k6.

Capture deterministic responsive snapshots at 1440×1000, 390×844 iOS Safari, and 412×915 Android Chrome for cover crop, first wall, partial final row, viewer, and reduced-motion open state. Automated geometry assertions, not screenshot tolerance alone, decide the justified-row acceptance criterion.

- [ ] **Step 4: Run the complete public-gallery release gate on the baseline environment**

Run:

```bash
pnpm test
pnpm test:integration
pnpm playwright test apps/web/tests/e2e/public-gallery.spec.ts apps/web/tests/e2e/public-gallery-live.spec.ts apps/web/tests/e2e/public-gallery-viewer.spec.ts apps/web/tests/e2e/public-gallery-visual.spec.ts
pnpm typecheck
pnpm lint
pnpm build
pnpm perf:public-gallery
pnpm perf:public-gallery:sse
```

Expected: every command PASS on at least 8 vCPU/16 GiB RAM with SSD PostgreSQL and app/OSS in one Region. The reports show list p95 `< 500 ms`, `maxMountedPhotos <= 80`, `maxDepthAffectedPhotos <= 40`, `maxMainThreadTaskMs <= 100`, `animationFpsP50 >= 50`, complete-row remainder `<= gap + 1 px`, and all 300 Node stream readers receiving every committed change within five seconds, including the 60-client replay. Preserve both JSON reports, the k6 API summary, and four-browser screenshots as CI artifacts.

- [ ] **Step 5: Commit the acceptance gates**

```bash
git add scripts/seed/public-gallery-perf.ts tests/perf/public-gallery-api.k6.ts tests/perf/public-gallery-browser.mjs tests/perf/public-gallery-sse.mjs apps/web/tests/e2e/public-gallery-visual.spec.ts apps/web/tests/e2e/public-gallery.spec.ts apps/web/tests/e2e/public-gallery-live.spec.ts apps/web/tests/e2e/public-gallery-viewer.spec.ts package.json pnpm-lock.yaml
git commit -m "test: enforce public gallery acceptance gates"
```
