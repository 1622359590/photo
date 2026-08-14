# Team Photo Album MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a team-owned multi-event photo album with separate public and upload QR codes, direct-to-OSS uploads, derived web images, and an interactive gap-free gallery.

**Architecture:** Keep the existing Next.js monorepo and add PostgreSQL repositories, encrypted OSS configuration, signed direct uploads, and one database-polled media worker. Public pages poll for newly processed photos; the MVP does not add Redis, SSE, RAW decoding isolation, multi-tenant permissions, or object-version cleanup.

**Tech Stack:** Node.js 22, pnpm 10, TypeScript 5.9, Next.js 16, React 19, PostgreSQL 17, `pg`, `argon2`, `ali-oss`, `sharp`, Zod, Vitest, Playwright.

## Global Constraints

- Preserve Node.js `>=22.12.0 <23` and pnpm `10.15.1`.
- Use one administrator role; every authenticated administrator may manage all events.
- Public gallery and upload links are different. Only the upload link contains an unguessable token.
- Originals remain private in OSS. Never expose the AccessKey Secret to browser JavaScript, QR codes, URLs, or logs.
- Upload bytes go directly from the browser to OSS using a signed PUT URL.
- Default file limit is `500_000_000` bytes and is configurable.
- Accept JPEG, PNG, WebP, HEIC, and HEIF; preserve the original if derivative generation fails.
- RAW files may be stored and downloaded by administrators, but RAW previews are outside the MVP.
- Use justified rows, not fixed CSS spans. Honor `prefers-reduced-motion`.
- Implement test-first and create one commit after each task passes its focused verification.

---

### Task 1: PostgreSQL, Administrator Login, and Event Management

**Files:**
- Modify: `package.json`, `pnpm-lock.yaml`, `packages/db/package.json`, `packages/db/src/index.ts`
- Create: `packages/db/src/client.ts`, `packages/db/src/migrate.ts`, `packages/db/src/migrations/0001_mvp_core.sql`
- Create: `packages/db/src/repositories/admins.ts`, `packages/db/src/repositories/events.ts`
- Create: `apps/web/src/server/env.ts`, `apps/web/src/server/auth/password.ts`, `apps/web/src/server/auth/session.ts`, `apps/web/src/server/auth/require-admin.ts`
- Create: `apps/web/src/app/admin/login/page.tsx`, `apps/web/src/app/admin/events/page.tsx`, `apps/web/src/app/admin/events/new/page.tsx`, `apps/web/src/app/admin/events/[eventId]/page.tsx`
- Create: `apps/web/src/app/api/admin/login/route.ts`, `apps/web/src/app/api/admin/logout/route.ts`, `apps/web/src/app/api/admin/events/route.ts`, `apps/web/src/app/api/admin/events/[eventId]/route.ts`
- Test: `tests/integration/mvp-core-schema.test.ts`, `tests/unit/session.test.ts`, `apps/web/tests/e2e/admin-events.spec.ts`

**Interfaces:**
- Consumes: existing Vitest/Playwright setup and the `@team-photo/db` package boundary.
- Produces: `withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T>`, `requireAdmin(): Promise<{id:string;username:string}>`, `EventRecord`, `createEvent(input)`, `updateEvent(id,input)`, and `getEventBySlug(slug)`.

- [ ] **Step 1: Write the failing schema test**

Migrate an isolated PostgreSQL database, insert one administrator and two events, and assert duplicate slugs fail while per-event covers remain distinct:

```ts
expect(rows.map((row) => row.cover_key)).toEqual([
  "events/summer/cover.jpg",
  "events/winter/cover.jpg",
]);
await expect(insertEvent({ slug: "summer" })).rejects.toMatchObject({ code: "23505" });
```

Run `pnpm vitest run --project integration tests/integration/mvp-core-schema.test.ts`; expect FAIL because the migration is missing.

- [ ] **Step 2: Add the database runtime and core migration**

Pin `pg`, `@types/pg`, and `argon2`. Add a root `db:migrate` script. Create `admins`, `admin_sessions`, and `events`; `events` contains `slug UNIQUE`, name, description, date, location, desktop/mobile cover keys, Logo key, theme color, `accepting_uploads`, `public_downloads`, and timestamps. The migration runner executes sorted SQL files transactionally and records filenames in `schema_migrations`.

Use this slug constraint and event defaults:

```sql
slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,64}$'),
theme_color text NOT NULL DEFAULT '#111827',
accepting_uploads boolean NOT NULL DEFAULT true,
public_downloads boolean NOT NULL DEFAULT true
```

- [ ] **Step 3: Write failing session and repository tests**

Freeze time and assert that the raw session bearer is not stored, expired cookies fail, and the session cookie includes `HttpOnly`, `Secure`, `SameSite=Lax`, and `Path=/`. Assert event create/read/update round trips all presentation fields.

Run `pnpm vitest run --project unit tests/unit/session.test.ts` and the schema integration test; expect failures from missing auth and repositories.

- [ ] **Step 4: Implement authentication and repositories**

Hash passwords with Argon2id. Generate 32 random session bytes, return the base64url bearer once, store `sha256(bearer)`, and expire sessions after seven days. Parse `DATABASE_URL`, `OSS_MASTER_KEY_B64`, and `APP_ORIGIN` with Zod. Every event mutation updates `updated_at` and returns `EventRecord`.

- [ ] **Step 5: Write the failing administrator E2E test**

Seed an administrator, log in, create “夏季发布会” and “冬季年会” with distinct cover metadata, and verify both cards. Verify unauthenticated `/admin/events` redirects to `/admin/login`.

Run `pnpm test:e2e -- apps/web/tests/e2e/admin-events.spec.ts`; expect FAIL because the routes do not exist.

- [ ] **Step 6: Implement the administrator UI and APIs**

Build authenticated event list/create/edit pages. Validate payloads with Zod and support all event fields from Step 2. Return field errors without echoing password or Secret data. Do not add roles, tenants, billing, or audit screens.

- [ ] **Step 7: Verify and commit**

Run:

```bash
pnpm vitest run --project unit tests/unit/session.test.ts
pnpm vitest run --project integration tests/integration/mvp-core-schema.test.ts
pnpm typecheck && pnpm lint
pnpm test:e2e -- apps/web/tests/e2e/admin-events.spec.ts
```

Commit `git commit -m "feat: add admin event management"` with the Task 1 files.

---

### Task 2: Encrypted OSS Settings and Signed Direct Uploads

**Files:**
- Modify: `apps/web/package.json`, `packages/oss/package.json`, `packages/oss/src/index.ts`, `packages/db/src/index.ts`, `pnpm-lock.yaml`
- Create: `packages/db/src/migrations/0002_storage_settings.sql`
- Create: `packages/oss/src/settings-crypto.ts`, `packages/oss/src/client.ts`, `packages/oss/src/signed-put.ts`
- Create: `packages/db/src/repositories/storage-settings.ts`
- Create: `apps/web/src/app/admin/settings/storage/page.tsx`
- Create: `apps/web/src/app/api/admin/settings/storage/route.ts`, `apps/web/src/app/api/admin/settings/storage/test/route.ts`, `apps/web/src/app/api/admin/uploads/sign/route.ts`
- Test: `packages/oss/tests/unit/settings-crypto.test.ts`, `packages/oss/tests/unit/signed-put.test.ts`, `tests/security/oss-secret.test.ts`

**Interfaces:**
- Consumes: Task 1 `requireAdmin`, transactions, and `EventRecord.acceptingUploads`.
- Produces: `encryptSecret(secret,masterKey,settingsId)`, `decryptSecret(envelope,masterKey,settingsId)`, `testStorageConnection(settings)`, and `issueSignedPut({eventId,fileName,contentType,sizeBytes}): Promise<{objectKey:string;url:string;headers:Record<string,string>;expiresAt:string}>`.

- [ ] **Step 1: Write failing encryption tests**

Assert AES-256-GCM round-trip, fresh ciphertext for repeated input, failure with the wrong settings ID as AAD, and serialization that exposes only `secretConfigured: true`.

```ts
expect(JSON.stringify(publicSettings)).not.toContain(secret);
expect(publicSettings.secretConfigured).toBe(true);
```

Run `pnpm vitest run --project unit packages/oss/tests/unit/settings-crypto.test.ts`; expect FAIL.

- [ ] **Step 2: Implement encrypted settings storage**

Create the table in the immutable `0002_storage_settings.sql` migration with Region, Endpoint, Bucket, optional public domain, AccessKey ID, AES-GCM envelope, and `max_file_bytes`. Decode `OSS_MASTER_KEY_B64` to exactly 32 bytes, use a fresh 12-byte nonce, and bind the settings UUID as AAD. Blank Secret on edit keeps the old ciphertext; API reads return `secretConfigured`, never ciphertext.

- [ ] **Step 3: Write failing signed PUT tests**

Use a fake clock and OSS adapter. Assert 15-minute expiry, exact random keys under `originals/{eventId}/{uuid}/source`, bound `Content-Type`, rejection above `max_file_bytes`, and rejection when uploads are paused.

Run `pnpm vitest run --project unit packages/oss/tests/unit/signed-put.test.ts`; expect FAIL.

- [ ] **Step 4: Implement OSS connection testing and signing**

Pin `ali-oss` behind a narrow adapter. Connection testing puts, heads, reads, and deletes `connection-tests/{uuid}.txt`, with delete attempted in `finally`. Signed PUT issuance generates the key server-side and never accepts an object key from the browser.

- [ ] **Step 5: Implement the settings page and security barrier**

Build fields for Region, Endpoint, Bucket, domain, AccessKey ID, Secret, and byte limit. Display Secret as `••••••••`. Add “测试连接”. In `tests/security/oss-secret.test.ts`, capture rendered/API data and logger calls during an OSS failure; assert they contain neither the Secret nor master key.

- [ ] **Step 6: Verify and commit**

Run:

```bash
pnpm vitest run --project unit packages/oss/tests/unit
pnpm vitest run --project security tests/security/oss-secret.test.ts
pnpm typecheck && pnpm lint
```

Commit `git commit -m "feat: add encrypted OSS configuration"` with the Task 2 files.

---

### Task 3: Separate Upload QR Code and Browser Batch Upload

**Files:**
- Modify: `apps/web/package.json`, `apps/web/src/server/env.ts`, `packages/db/src/index.ts`, `pnpm-lock.yaml`
- Create: `packages/db/src/migrations/0003_uploads_and_photos.sql`
- Create: `packages/db/src/repositories/upload-tokens.ts`, `packages/db/src/repositories/photos.ts`
- Create: `apps/web/src/server/uploads/token.ts`
- Create: `apps/web/src/app/api/admin/events/[eventId]/upload-link/route.ts`
- Create: `apps/web/src/app/api/uploads/bootstrap/route.ts`, `apps/web/src/app/api/uploads/sign/route.ts`, `apps/web/src/app/api/uploads/complete/route.ts`
- Create: `apps/web/src/app/u/[eventSlug]/page.tsx`, `apps/web/src/components/upload/upload-queue.tsx`, `apps/web/src/components/upload/xhr-put.ts`
- Test: `tests/unit/upload-token.test.ts`, `apps/web/tests/e2e/batch-upload.spec.ts`

**Interfaces:**
- Consumes: Task 2 signed PUT issuance and Task 1 event upload switch.
- Produces: `rotateUploadToken(eventId)`, `verifyUploadToken(eventId,token)`, `createPhotoAfterUpload(input)`, and `uploadOne(file,onProgress,signal)`.

- [ ] **Step 1: Write failing upload-token tests**

Assert storage of `sha256(token)`, old-token invalidation after rotation, upload URL `/u/{slug}#token={raw}`, and public URL `/a/{slug}` without a token. Run the focused unit test; expect FAIL.

- [ ] **Step 2: Add upload tokens, photos, jobs, and upload-session configuration**

Create these structures in the immutable `0003_uploads_and_photos.sql` migration: `upload_tokens(event_id PRIMARY KEY, token_hash, rotated_at)`; `photo_status` with `uploaded`, `processing`, `published`, `failed`, and `hidden`; `photos` with original key/name/type/size, dimensions, thumbnail/display keys, status, safe error, and `(event_id,created_at DESC,id DESC)` index; and `media_jobs` with unique `photo_id`, status, attempts, availability, lease owner/expiry, and last error. Add `UPLOAD_SESSION_KEY_B64` to the Zod environment schema and require it to decode to exactly 32 bytes.

- [ ] **Step 3: Implement bootstrap, sign, and completion APIs**

The client reads the fragment, exchanges it for a 30-minute event-bound HttpOnly cookie signed with HMAC-SHA-256 using `UPLOAD_SESSION_KEY_B64`, then removes the fragment with `history.replaceState`. Sign validates the cookie, event switch, type, and size. Complete heads the exact OSS key, verifies size/type, and inserts photo plus job transactionally. Repeating completion for the same `original_key` returns the existing photo without another job. Token rotation invalidates new bootstrap exchanges immediately; already exchanged cookies expire within 30 minutes.

- [ ] **Step 4: Write the failing batch-upload E2E test**

Select three fixtures through a fake OSS transport. Assert independent progress, one injected 503 without cancelling siblings, retry signs a new URL for only the failed file, reload exposes no token in the address bar, and a paused event shows “当前活动已暂停上传”. Run the focused E2E test; expect FAIL.

- [ ] **Step 5: Implement batch upload and both QR cards**

Use `XMLHttpRequest` and `xhr.upload.onprogress`, limit concurrency to three, allow per-file cancel/retry, and accept `.jpg,.jpeg,.png,.webp,.heic,.heif,.dng,.cr2,.nef,.arw`. Pin `qrcode` and render separately labelled public and staff-upload cards with copy/download actions. Upload-token rotation requires confirmation and never changes the public URL.

- [ ] **Step 6: Verify and commit**

Run:

```bash
pnpm vitest run --project unit tests/unit/upload-token.test.ts
pnpm test:e2e -- apps/web/tests/e2e/batch-upload.spec.ts
pnpm typecheck && pnpm lint
```

Commit `git commit -m "feat: add QR batch uploads"` with the Task 3 files.

---

### Task 4: Media Worker and Photo Status Management

**Files:**
- Modify: `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `packages/db/src/index.ts`
- Create: `packages/db/src/repositories/media-jobs.ts`
- Create: `apps/worker/package.json`, `apps/worker/tsconfig.json`, `apps/worker/src/index.ts`, `apps/worker/src/processor.ts`, `apps/worker/src/derivatives.ts`
- Create: `apps/web/src/app/admin/events/[eventId]/photos/page.tsx`
- Create: `apps/web/src/app/api/admin/photos/[photoId]/retry/route.ts`, `apps/web/src/app/api/admin/photos/[photoId]/visibility/route.ts`, `apps/web/src/app/api/admin/photos/[photoId]/original/route.ts`
- Test: `tests/integration/media-jobs.test.ts`, `apps/worker/tests/unit/derivatives.test.ts`

**Interfaces:**
- Consumes: Task 3 photo/jobs and Task 2 OSS adapter.
- Produces: `leaseNextJob(workerId,leaseSeconds)`, `completeJob(jobId,result)`, `failJob(jobId,safeMessage)`, and `deriveImage(inputPath,outputDir)`.

- [ ] **Step 1: Write failing lease tests**

Lease concurrently from two PostgreSQL clients and assert different job IDs. Advance past a lease and assert it is available again. Complete the same job twice and assert one published photo. Run the focused integration test; expect FAIL.

- [ ] **Step 2: Implement the durable queue**

Lease with `FOR UPDATE SKIP LOCKED`. Record status, attempts, availability, lease owner/expiry, and last error. Successful completion updates derivative keys, dimensions, and photo status transactionally. After three failures set photo/job to failed; manual retry clears the error and queues it.

- [ ] **Step 3: Write failing derivative tests**

For landscape, portrait, and EXIF-rotated JPEG fixtures, assert thumb fits 640×640, display fits 2560×2560, no enlargement, sRGB JPEG output, and corrected dimensions. If Sharp reports HEIF input support, test a HEIC fixture; otherwise assert the safe failure “当前服务器不支持 HEIC 解码，可保留原片并稍后重试”. Run the test; expect FAIL.

- [ ] **Step 4: Implement the worker**

Pin `sharp`. Use one temporary directory per job, download the original, call `rotate()` before resizing, upload `derived/{eventId}/{photoId}/thumb.jpg` and `display.jpg`, and clean up in `finally`. Apply a 30-second image timeout. On SIGTERM stop leasing and wait at most 45 seconds for the current job.

- [ ] **Step 5: Implement administrator photo controls**

List newest photos with status and safe error text. Add retry, hide/show, and an authenticated 120-second original download. Never render raw OSS keys in HTML.

- [ ] **Step 6: Verify and commit**

Run the media integration/unit tests, `pnpm typecheck`, and `pnpm lint`; all must exit 0. Commit `git commit -m "feat: process and manage event photos"` with Task 4 files.

---

### Task 5: Public Album, Gap-Free Gallery, and Physical Viewer Motion

**Files:**
- Modify: `apps/web/src/app/layout.tsx`
- Create: `apps/web/src/app/globals.css`, `packages/db/src/repositories/public-gallery.ts`
- Create: `apps/web/src/app/a/[eventSlug]/page.tsx`
- Create: `apps/web/src/app/api/public/events/[eventSlug]/photos/route.ts`, `apps/web/src/app/api/public/photos/[photoId]/image/route.ts`, `apps/web/src/app/api/public/photos/[photoId]/download/route.ts`
- Create: `apps/web/src/components/gallery/justified-layout.ts`, `apps/web/src/components/gallery/photo-wall.tsx`, `apps/web/src/components/gallery/photo-viewer.tsx`
- Test: `tests/unit/justified-layout.test.ts`, `apps/web/tests/e2e/public-gallery.spec.ts`

**Interfaces:**
- Consumes: published photos, event presentation fields, and signed GET support.
- Produces: `layoutJustified(items,containerWidth,targetHeight,gap): GalleryRow[]`, cursor-based `listPublishedPhotos(eventId,cursor,limit)`, and `/a/{eventSlug}`.

- [ ] **Step 1: Write failing justified-row tests**

Test mixed ratios at 375, 768, and 1440 pixels. For every completed row assert the sum of widths and gaps differs from the container by no more than one pixel. Assert order, positive sizes, and an unstretched left-aligned final row. Run the focused test; expect FAIL.

- [ ] **Step 2: Implement justified rows**

Accumulate aspect ratios to the target width, then derive one shared row height from available width. Return explicit sizes. Render only viewport rows plus two overscan rows, using server width/height to avoid layout shift.

- [ ] **Step 3: Write the failing public-gallery E2E test**

Seed two events and 80 published photos. Assert distinct covers, anonymous access, one-pixel completed-row tolerance, cursor loading without duplicate IDs, measured open/close motion, keyboard/swipe navigation, hidden-photo 404, disabled-download 404, and opacity-only reduced motion. Run the focused E2E test; expect FAIL.

- [ ] **Step 4: Implement public queries and image endpoints**

List only published photos with `(created_at,id)` descending cursor pagination and maximum 60 items. Re-read status before issuing every signed GET. Use 10-minute inline and 2-minute attachment URLs; return 404 for hidden, failed, missing, or disabled downloads.

- [ ] **Step 5: Build the cover and wall**

Use each event’s own desktop/mobile cover, name, date, location, description, photo count, and theme. Poll the first page every 10 seconds while visible and prepend unseen IDs without closing the viewer. Use 10-pixel desktop and 6-pixel mobile gaps. Empty events show “照片正在上传中”.

- [ ] **Step 6: Implement physical-feeling viewer motion**

Measure the selected thumbnail `DOMRect`; animate a fixed clone to the viewer contain rectangle over 360 ms with `cubic-bezier(.2,.8,.2,1)`. Scale rendered neighbors to `.94`, reduce brightness to `.55`, and blur 2px. Reverse to the source rect on close. Reduced motion skips scale/blur/rect interpolation and fades for 120 ms. Trap focus and restore it to the originating thumbnail.

- [ ] **Step 7: Run full verification and commit**

Run:

```bash
pnpm test
pnpm test:integration
pnpm test:security
pnpm typecheck
pnpm lint
pnpm build
pnpm test:e2e
```

All commands must exit 0. Commit `git commit -m "feat: add interactive public photo gallery"` with Task 5 files.

## Completion Boundary

The MVP is complete when all five task commits exist and Task 5 full verification passes. Deployment automation, CDN integration, likes, RAW preview coverage, multi-role administration, SSE, and lifecycle cleanup remain separate future decisions.
