# Task 3 report: Separate Upload QR Code and Browser Batch Upload

## Implementation

- Added immutable migration `0003_uploads_and_photos.sql` with hashed upload tokens, photo/media-job state, photo ordering index, and job leasing fields.
- Added upload-token and photo repositories. `createPhotoAfterUpload` inserts the photo and exactly one job inside a transaction; a repeated original key returns the existing photo.
- Added HMAC-SHA-256, 30-minute event-bound upload cookies and HMAC upload receipts. A receipt binds the event, exact signed object key, filename, MIME type, size, and signed-PUT expiry.
- Added bootstrap, sign, and complete APIs. Completion heads the receipt-bound object key, checks actual `Content-Length` and `Content-Type` against the signed facts and canonical OSS allow-list, deletes rejected objects, and only then creates the photo/job.
- Added an upload QR generation endpoint and two labelled QR cards. The public URL remains `/a/{slug}`; staff URLs use only a fragment token. QR rotation asks for confirmation and does not alter the public URL.
- Added the `/u/[eventSlug]` upload page, fragment removal with `history.replaceState`, XHR PUT progress, three-at-a-time scheduling, per-file cancel/retry, and the canonical media/RAW extension list.
- Added `qrcode@1.5.4` and broadened `connect-src` to permit HTTPS signed OSS PUT destinations.

## RED / GREEN evidence

### Upload-token unit test

RED command:

```sh
PATH=/opt/homebrew/opt/node@22/bin:$PATH pnpm vitest run --project unit tests/unit/upload-token.test.ts
```

RED result: failed as expected because `../../apps/web/src/server/uploads/token` did not exist (`Cannot find module`).

GREEN command:

```sh
PATH=/opt/homebrew/opt/node@22/bin:$PATH pnpm vitest run --project unit tests/unit/upload-token.test.ts
```

GREEN result: `1 passed`, `2 passed` tests.

### Batch-upload E2E test

RED command:

```sh
PATH=/opt/homebrew/opt/node@22/bin:$PATH DATABASE_URL='postgresql://team_photo:team_photo_test_pw@127.0.0.1:5432/team_photo_test' pnpm test:e2e -- apps/web/tests/e2e/batch-upload.spec.ts
```

Initial execution exposed the strict `connect-src 'self'` policy: the fake signed cross-origin PUTs were blocked and siblings showed upload failures. The policy was updated for HTTPS signed object-storage endpoints.

GREEN command:

```sh
PATH=/opt/homebrew/opt/node@22/bin:$PATH DATABASE_URL='postgresql://team_photo:team_photo_test_pw@127.0.0.1:5432/team_photo_test' pnpm test:e2e -- apps/web/tests/e2e/batch-upload.spec.ts
```

GREEN result: `1 passed (5.0s)`. The test uses Playwright routes for bootstrap/sign/complete and `https://fake-oss.test`, injects one 503, confirms siblings complete, then retries and re-signs only `b.jpg`; it also checks token fragment removal and paused-event copy.

## Verification

```sh
PATH=/opt/homebrew/opt/node@22/bin:$PATH pnpm test
# 6 files passed, 29 tests passed

PATH=/opt/homebrew/opt/node@22/bin:$PATH DATABASE_URL='postgresql://team_photo:team_photo_test_pw@127.0.0.1:5432/team_photo_test' pnpm test:integration
# 2 files passed, 3 tests passed

PATH=/opt/homebrew/opt/node@22/bin:$PATH pnpm test:security
# 2 files passed, 2 tests passed

PATH=/opt/homebrew/opt/node@22/bin:$PATH pnpm typecheck
# all 5 workspace packages passed

PATH=/opt/homebrew/opt/node@22/bin:$PATH pnpm lint
# all 5 workspace packages passed
```

`git diff --check` also completed with no whitespace errors.

## Files

- `apps/web/package.json`, `pnpm-lock.yaml`, `apps/web/next.config.ts`
- `apps/web/src/server/env.ts`, `apps/web/src/server/uploads/token.ts`
- `apps/web/src/app/api/admin/events/[eventId]/upload-link/route.ts`
- `apps/web/src/app/api/uploads/{bootstrap,sign,complete}/route.ts`
- `apps/web/src/app/u/[eventSlug]/page.tsx`
- `apps/web/src/components/upload/{upload-queue,xhr-put}.tsx`
- `apps/web/src/app/admin/events/[eventId]/page.tsx`
- `packages/db/src/migrations/0003_uploads_and_photos.sql`
- `packages/db/src/repositories/{upload-tokens,photos}.ts`, `packages/db/src/index.ts`
- `tests/unit/upload-token.test.ts`, `apps/web/tests/e2e/batch-upload.spec.ts`

## Self-review

- Raw upload bearer values are returned only at rotation time and never persisted; verification uses constant-time digest comparison.
- Bootstrap rechecks the current hash, so a rotated token invalidates subsequent exchanges. Exchanged cookies are signed, HttpOnly, event-bound, and expire after 30 minutes.
- Completion accepts only a receipt-bound signed key, heads that exact key, validates actual byte length and MIME type, and deletes a malformed/oversized/unsupported object before any database write.
- The canonical `isAllowedUploadType` policy is reused for both sign and completion; no weaker UI/server allow-list was created.
- The direct-upload CSP change is necessary for HTTPS OSS signed PUT URLs. It intentionally permits HTTPS connections rather than a single static host because the encrypted storage configuration is runtime-configurable.
- Generated `graphify-out/` analysis output was removed and is not part of the commit.

## Concerns

- Deployment must set `UPLOAD_SESSION_KEY_B64` to a Base64 value decoding to exactly 32 bytes; invalid or missing values deliberately reject upload-session operations.
- The E2E uses a fake OSS browser transport as required. It does not call a real OSS service; production OSS header-shape compatibility relies on the `ali-oss` `head()` response (`res.headers`).
