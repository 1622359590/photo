# Heavy Media, Resumable Upload, and Operations Implementation Plan

> Superseded for MVP execution by `2026-08-14-team-photo-album-mvp.md`; retained as a future hardening reference.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend the working standard-image photo-live loop to handle 5 GB resumable uploads, HEIC/TIFF and the declared RAW families in an isolated decoder, then add safe trash/deletion and production operations.

**Architecture:** This plan extends the upload tickets, frozen objects, media jobs, photo variants, and public change log delivered by the first three plans. Browser uploads remain direct to the private versioned incoming Bucket; the worker only orchestrates immutable attempt directories and launches one credential-free decoder container per file. Destructive cleanup uses durable tombstones and may list object versions only under one ticket-owned random prefix before freezing exact `key + versionId` targets.

**Tech Stack:** Node.js `>=22.12.0 <23`, pnpm 10.15.1, TypeScript 5.9, Next.js 16.3, React 19.2, PostgreSQL 17 with `pg` and Drizzle ORM, Aliyun OSS Browser/Node SDK, IndexedDB, Vitest 3.2.4, Playwright 1.55.0, Docker/OCI, libvips 8.17.2, libheif 1.22.0, LibRaw 0.21.4, ExifTool 13.36, pino 10.

## Global Constraints

- Complete `2026-08-12-team-photo-live-foundation.md`, `2026-08-12-team-photo-live-upload-pipeline.md`, and `2026-08-12-team-photo-live-public-gallery.md` first; this plan consumes their database and service contracts. The upload plan owns the base JPEG/PNG/WebP decoder, media worker files, `commitPublishedAttempt()`, and Task 9's standard photo-management UI/API; this plan modifies those files only to add heavy-media behavior.
- Accept JPEG, PNG, WebP, HEIC/HEIF, TIFF, CR2, CR3, NEF, NRW, ARW, DNG, RAF, ORF, and RW2; recognize by magic bytes and successful decode, never by extension or browser MIME alone.
- The system hard limit and new-event default start at exactly 500,000,000 bytes (500 MB); owners may configure exactly 10,000,000 through 5,000,000,000 bytes (10 MB–5 GB), and effective limits use `min(system, event, upload-token)`.
- Use simple Put below exactly 20,000,000 bytes (20 MB) and multipart upload at or above that threshold; multipart part size is 8 MiB and per-file concurrency is 3.
- STS credentials last 900 seconds and refresh when fewer than 180 seconds remain; `acceptUntil` is two hours after ticket creation.
- A ticket-owned upload session must expire at least ten minutes after its latest `acceptUntil`; active, draining, and revoked semantics are mandatory.
- The incoming and publish Buckets remain private and versioned. Originals and quarantine objects are never public.
- The incoming Bucket has an OSS lifecycle rule that aborts incomplete multipart uploads after one day; it is a final safety net for a process crash between OSS initiation and database persistence, not a replacement for recorded abort jobs.
- Versioning makes `x-oss-forbid-overwrite` ineffective. Every ticket owns `incoming/{shard}/{eventId}/{ticketId}/{uploadUuid}.{ext}`; version enumeration is allowed only with that ticket directory as `oss:Prefix`, and every result must equal the stored source Key.
- The long-lived cleaner identity may only assume the cleanup role. For each tombstone or asset-cleanup batch, issue a 900-second STS session policy that allows `oss:ListObjectVersions` only for the one stored ticket prefix when source-version discovery is required, `oss:DeleteObjectVersion` only for exact recorded object-Key resources, and `oss:AbortMultipartUpload` only for exact recorded multipart-Key resources. A server-side allowlist admits only the batch's persisted versionId/uploadId values before the SDK call; `oss:DeleteObject` without a version ID is not a substitute and Bucket-wide object listing is forbidden.
- The decoder runtime is non-root, has no network or cloud/database credentials, uses a read-only root filesystem, `no-new-privileges`, seccomp, 256 file descriptors, 2 vCPU, 2 GiB RAM, and at most `min(sourceBytes * 2, 2 GiB)` writable scratch.
- Decoder wall clocks are 60 seconds for regular media and 180 seconds for RAW; decoded dimensions are limited to 200 megapixels.
- Derivatives are fixed: thumb WebP longest edge 480 quality 75; display WebP longest edge 2,400 quality 82; download progressive JPEG longest edge 6,000 quality 92 with 4:2:0 chroma. Never upscale.
- Apply orientation and ICC-to-sRGB conversion. Remove all EXIF/XMP/IPTC from public variants; never publish GPS or camera serial numbers. Watermark display and download variants only.
- A RAW embedded preview is acceptable only when full decode fails and either preview dimension is at least 2,000 pixels; record `embedded_preview` as the source.
- Regular and RAW queues have separate concurrency budgets. On the 8 vCPU baseline, default to three regular decoder slots and one RAW decoder slot; saturated RAW work must not consume the regular allocation. Operators may lower either value but may not configure `2 × (regular + raw)` above detected CPU count without an explicit `MEDIA_ALLOW_CPU_OVERSUBSCRIPTION=true` release override.
- Trash retains photos for 30 days and restores exactly to `preTrashState`. Mark `deleted` only after all recorded source versions, quarantine versions, variants, attempt objects, and multipart uploads are gone.
- Reuse the upload plan's standard administrator failure list, JPEG/PNG/WebP retry, decoder-capability display, two-minute original download, and bulk hide/restore services. This plan adds only HEIC/TIFF/RAW capability data, heavy-format retry routing, and trash/permanent-deletion behavior.
- Do not log bootstrap codes, session tokens, permanent or temporary OSS secrets, callback bodies, or signed query strings.
- Run unit and fake-adapter integration tests on every commit. Tests needing Linux namespaces, Docker, real OSS, or the private RAW corpus are explicit acceptance gates and must never silently skip in production release CI.

---

## File Structure

```text
package.json                     # Media/ops/security/acceptance commands
pnpm-lock.yaml                   # New observability workspace importer
apps/web/src/server/composition.ts# Required schema version 0008→0011
apps/web/src/features/uploader/
  file-fingerprint.ts            # Stable first/last MiB fingerprint
  checkpoint-store.ts            # IndexedDB persistence scoped by ticket and file
  multipart-client.ts            # Simple/multipart selection, resume, refresh, abort
  SimpleUploadQueue.tsx          # Existing per-file state extended with multipart scheduling
  upload-types.ts                # Heavy declaration and upload-mode DTOs
apps/web/src/server/uploads/
  upload-ticket-service.ts       # Decimal limits, heavy declarations, credential refresh
  upload-completion-service.ts   # Existing exact completion plus multipart close
  multipart-upload-service.ts    # Durable server-side InitiateMultipartUpload
apps/web/src/server/photos/
  photo-admin-service.ts         # Existing controls extended for heavy retries/capabilities
  photo-trash-service.ts         # Trash-specific transitions and permanent-delete request
apps/web/src/features/admin-photos/HeavyMediaCapabilitiesCard.tsx
apps/web/src/app/api/uploads/[uploadId]/credentials/route.ts
apps/web/src/app/api/uploads/[uploadId]/multipart/route.ts
apps/web/src/app/api/uploads/[uploadId]/complete/route.ts
apps/web/src/app/api/admin/events/[eventId]/uploads/emergency-cancel/route.ts
apps/web/src/app/api/admin/events/[eventId]/photos/trash/route.ts
apps/web/src/app/api/admin/events/[eventId]/photos/restore-trash/route.ts
apps/web/src/app/api/admin/photos/[photoId]/delete/route.ts
apps/web/src/app/api/admin/media-capabilities/route.ts
apps/web/src/app/api/health/ready/route.ts
apps/web/src/app/(admin)/admin/events/[eventId]/page.tsx

apps/worker/src/media/
  lease-repository.ts            # SKIP LOCKED leases, queue quotas, fencing generations
  orchestrator.ts                # Download frozen source, launch sandbox, publish attempt
  decoder-runner.ts              # OCI invocation with enforced resource boundary
  result-validator.ts            # Verify manifest/output size/type/metadata before upload
  variant-publisher.ts           # Attempt Keys and winning CAS transaction
apps/worker/src/cleanup/
  multipart-reconciler.ts        # Abort recorded stale multipart uploads
  deletion-planner.ts            # Freeze exact version/object/upload targets
  deletion-worker.ts             # Idempotent per-target removal and final CAS
  trash-expiry-scheduler.ts      # Bounded 30-day expiry scan and staged planning
  orphan-reconciler.ts           # Repair recorded incomplete attempts without Bucket scans
  event-asset-cleaner.ts         # Exact-version cleanup for expired assets and failed-copy orphans
apps/worker/src/health.ts         # Worker heartbeat and queue readiness

apps/decoder-sandbox/
  Dockerfile                     # Pinned decoder build and non-root runtime
  package.json                   # Existing sandbox scripts/dependencies extended
  tsconfig.json                  # Existing sandbox TypeScript project extended
  src/main.ts                    # Manifest-in/result-out process entry
  src/probe.ts                   # Magic, pixels, dimensions, embedded preview probe
  src/heavy-decode.ts            # HEIF/TIFF/RAW decoder routing added to the base decoder
  src/derive.ts                  # Existing fixed sRGB derivative generation
  src/metadata-audit.ts          # Public output metadata rejection
  src/capabilities.ts            # Locked runtime version/support projection

packages/contracts/src/media.ts  # Format, queue, decoder manifest/result contracts
packages/contracts/src/uploads.ts# Fingerprint/checkpoint/refresh/complete contracts
packages/contracts/src/deletion.ts# Tombstone target and cleanup result contracts
packages/contracts/src/index.ts  # Re-export deletion and existing media/upload contracts
packages/db/src/schema/media.ts   # Queue and attempt extensions
packages/db/src/schema/photos.ts  # Deletion generation and expiry mappings
packages/db/src/schema/uploads.ts # Multipart-attempt mapping
packages/db/src/repositories/media-attempts.pg.ts# Durable pre-write attempt-object ledger
packages/db/src/repositories/uploads.pg.ts# Multipart ownership/abort persistence
packages/db/src/schema/deletion.ts# Tombstones and per-target outcomes
packages/db/src/repositories/deletion.pg.ts# Trash/tombstone transactional persistence
packages/db/src/index.ts         # Export new repositories/schema mappings
packages/db/tests/integration/migrations.test.ts# Ordered migration inventory
packages/db/migrations/0008_heavy_media.sql
packages/db/migrations/0009_multipart_upload.sql
packages/db/migrations/0010_photo_deletion.sql
packages/db/migrations/0011_deletion_fencing.sql
packages/oss/src/object-versions.ts# Exact-prefix ListObjectVersions guard
packages/oss/src/multipart.ts     # Browser-facing multipart adapter contract
packages/oss/src/cleanup-session.ts# Per-tombstone STS session-policy narrowing
packages/oss/src/index.ts        # Export multipart/version/cleanup adapters
packages/observability/
  package.json                   # @team-photo/observability manifest and exports
  tsconfig.json                  # Shared TypeScript package configuration
  src/index.ts                   # Public redaction export
  src/redact.ts                  # Shared structured log redaction

infra/decoder/seccomp.json
infra/compose/compose.production.yml
infra/nginx/photo-live.conf
infra/alerts/photo-live.rules.yml
scripts/media/import-acceptance-corpus.ts
scripts/media/verify-acceptance-corpus.ts
scripts/ops/check-config.ts
scripts/ops/reconcile.ts
scripts/security/scan-decoder-image.ts
security/decoder-vulnerability-policy.json

tests/fixtures/media/manifest.schema.json
tests/unit/file-fingerprint.test.ts
tests/unit/checkpoint-store.test.ts
tests/unit/media-contracts.test.ts
tests/unit/deletion-planner.test.ts
tests/integration/decoder-sandbox.test.ts
tests/integration/decoder-format-matrix.test.ts
tests/integration/media-queue-isolation.test.ts
tests/integration/media-attempt-ledger.test.ts
tests/integration/multipart-resume.test.ts
tests/integration/upload-complete.test.ts
tests/integration/upload-session-draining.test.ts
tests/integration/emergency-cancel.test.ts
tests/integration/trash-restore.test.ts
tests/integration/deletion-worker.test.ts
tests/integration/trash-expiry-scheduler.test.ts
tests/integration/photo-admin.test.ts
tests/integration/operations.test.ts
apps/web/tests/e2e/large-upload.spec.ts
apps/web/tests/e2e/photo-trash.spec.ts
apps/web/tests/e2e/admin-heavy-media.spec.ts
tests/security/decoder-isolation.test.ts
tests/security/cleanup-session-policy.test.ts
tests/security/decoder-image-scan.test.ts
tests/security/decoder-adversarial.test.ts
tests/security/log-redaction.test.ts
tests/perf/mixed-media.ts
tests/perf/concurrent-upload.ts
scripts/acceptance/heavy-media.ts
docs/operations/heavy-media-runbook.md
```

### Task 1: Lock Heavy-Media Contracts and Database State

**Files:**
- Modify: `packages/contracts/src/media.ts`
- Modify: `packages/contracts/src/uploads.ts`
- Create: `packages/db/migrations/0008_heavy_media.sql`
- Modify: `packages/db/src/schema/media.ts`
- Modify: `packages/db/src/schema/photos.ts`
- Modify: `packages/db/src/repositories/media-attempts.pg.ts`
- Modify: `packages/db/src/index.ts`
- Modify: `apps/web/src/server/composition.ts`
- Modify: `packages/db/tests/integration/migrations.test.ts`
- Modify: `apps/worker/src/media/lease-repository.ts`
- Modify: `apps/worker/src/media/variant-publisher.ts`
- Test: `tests/unit/media-contracts.test.ts`
- Test: `tests/integration/media-queue-isolation.test.ts`
- Test: `tests/integration/media-attempt-ledger.test.ts`

**Interfaces:**
- Consumes: `DbTransaction`, `PhotoStatus`, `ProcessingSource`, `ExactObjectVersion`, `UploadTicketView`, the existing `media_jobs` row, and the upload plan's single winning transaction `commitPublishedAttempt(tx: DbTransaction, input: PublishAttemptInput): Promise<{ photo: PublishedPhoto; sequence: bigint }>`.
- Produces: `classifyDeclaredExtension(name)`, the widened `DERIVATIVE_SPEC_V1`, `DecodeJobManifestV1`, `DecodeResultV1`, `MediaQueue`, `MediaJobLease`, `leaseMediaJob()`, `heartbeatMediaLease()`, `reserveMediaAttemptObject()`, and `markMediaAttemptObjectStored()`. It extends the existing `MediaFailure` mapping and reuses `recordMediaJobFailure()`; it does not add another publish/CAS function.

```ts
export function leaseMediaJob(input: { workerId: string; queues?: readonly MediaQueue[]; leaseMs: number; now: Date }): Promise<MediaJobLease | null>;
export function heartbeatMediaLease(input: { jobId: string; workerId: string; generation: bigint; extendMs: number; now: Date }): Promise<boolean>;
export function reserveMediaAttemptObject(tx: DbTransaction, input: ReserveMediaAttemptObjectInput): Promise<
  | { status: "reserved"; reservation: MediaAttemptObjectReservation }
  | { status: "fenced" }
>;
export function markMediaAttemptObjectStored(tx: DbTransaction, input: { reservationId: string; objectVersionId: string; byteSize: number; crc64: string; etag: string; now: Date }): Promise<"stored" | "cleanup-pending">;
export function recordMediaJobFailure(input: { jobId: string; generation: bigint; error: MediaFailure; now: Date }): Promise<"retry_wait" | "dead">;

export interface PublishAttemptInput {
  jobId: string; photoId: string; generation: bigint; attempt: number;
  sourceWidth: number; sourceHeight: number; processingSource: ProcessingSource;
  variants: readonly PublishedVariantInput[]; publishedAt: Date;
}
export function commitPublishedAttempt(tx: DbTransaction, input: PublishAttemptInput): Promise<{ photo: PublishedPhoto; sequence: bigint }>;
```

- [ ] **Step 1: Write failing contract and queue-isolation tests**

```ts
import { describe, expect, it } from "vitest";
import {
  classifyDeclaredExtension,
  DecodeJobManifestV1Schema,
  DecodeResultV1Schema,
  DERIVATIVE_SPEC_V1,
} from "@team-photo/contracts";

describe("heavy-media contracts", () => {
  it.each([
    ["a.CR2", "raw"], ["a.cr3", "raw"], ["a.NEF", "raw"],
    ["a.nrw", "raw"], ["a.arw", "raw"], ["a.dng", "raw"],
    ["a.raf", "raw"], ["a.orf", "raw"], ["a.rw2", "raw"],
    ["a.heic", "regular"], ["a.heif", "regular"], ["a.tiff", "regular"],
  ])("classifies %s", (name, family) => {
    expect(classifyDeclaredExtension(name)?.queue).toBe(family);
  });

  it("rejects credentials and remote URLs in decoder manifests", () => {
    const parsed = DecodeJobManifestV1Schema.safeParse({
      schemaVersion: 1, jobId: "job-1", attempt: 1, queue: "raw",
      inputPath: "https://bucket.oss.example/source.cr3", outputDir: "/out",
      sourceBytes: 100, declaredName: "source.cr3", credentials: { accessKeySecret: "secret" },
      limits: { cpu: 2, memoryBytes: 2147483648, scratchBytes: 200, fileDescriptors: 256, wallMs: 180000, maxPixels: 200000000 },
      derivatives: DERIVATIVE_SPEC_V1,
    });
    expect(parsed.success).toBe(false);
  });

  it("requires all three successful outputs", () => {
    expect(DecodeResultV1Schema.safeParse({ schemaVersion: 1, status: "ok", detectedFormat: "cr3", processingSource: "full_decode", width: 4000, height: 3000, outputs: [] }).success).toBe(false);
  });
});
```

```ts
it("reserves regular capacity while raw jobs are saturated", async () => {
  await seedJobs({ regular: 6, raw: 20 });
  expect(await lease("raw-1", ["raw"])).toMatchObject({ queue: "raw" });
  expect(await lease("raw-2", ["raw"])).toBeNull();
  expect(await lease("regular-1", ["regular"])).toMatchObject({ queue: "regular", generation: 1n });
  expect(await lease("regular-2", ["regular"])).toMatchObject({ queue: "regular" });
  expect(await lease("regular-3", ["regular"])).toMatchObject({ queue: "regular" });
  expect(await lease("regular-4", ["regular"])).toBeNull();
});
```

```ts
it("records an immutable attempt key before OSS write and rejects a stale deletion snapshot", async () => {
  const first = await db.withTransaction((tx) => reserveMediaAttemptObject(tx, {
    eventId, photoId, jobId, workerId: "raw-1", generation: 4n, attempt: 2,
    photoDeletionGeneration: 7n, variant: "display", storageConfigVersionId,
    bucket: "publish-private", objectKey: `attempt/${jobId}/2/display.webp`, now,
  }));
  expect(first).toMatchObject({ status: "reserved", reservation: { state: "reserved", objectVersionId: null } });
  expect(await ossPutCount()).toBe(0);

  await setPhotoDeletionGenerationForTest(photoId, 8n);
  await expect(db.withTransaction((tx) => reserveMediaAttemptObject(tx, {
    eventId, photoId, jobId, workerId: "raw-1", generation: 4n, attempt: 2,
    photoDeletionGeneration: 7n, variant: "thumb", storageConfigVersionId,
    bucket: "publish-private", objectKey: `attempt/${jobId}/2/thumb.webp`, now,
  }))).resolves.toEqual({ status: "fenced" });
});
```

- [ ] **Step 2: Run the focused tests and confirm the missing contracts fail**

Run: `pnpm vitest run tests/unit/media-contracts.test.ts tests/integration/media-queue-isolation.test.ts tests/integration/media-attempt-ledger.test.ts`

Expected: FAIL because the upload plan's base contract lacks the heavy-format union, split-queue fields, deletion snapshot, and durable pre-write attempt-object ledger.

- [ ] **Step 3: Add exact contracts, derivative specification, migration, and fenced leases**

```ts
export type MediaQueue = "regular" | "raw";
export type DetectedMediaFormat =
  | "jpeg" | "png" | "webp" | "heic" | "heif" | "tiff"
  | "cr2" | "cr3" | "nef" | "nrw" | "arw" | "dng" | "raf" | "orf" | "rw2";
export type DeclaredMediaClassification = { format: DetectedMediaFormat; queue: MediaQueue };
export function classifyDeclaredExtension(name: string): DeclaredMediaClassification | null;

export interface DecodeJobManifestV1 {
  schemaVersion: 1;
  jobId: string;
  attempt: number;
  queue: MediaQueue;
  inputPath: string;
  outputDir: string;
  sourceBytes: number;
  declaredName: string;
  limits: { cpu: 2; memoryBytes: 2147483648; scratchBytes: number; fileDescriptors: 256; wallMs: 60000 | 180000; maxPixels: 200000000 };
  derivatives: typeof DERIVATIVE_SPEC_V1;
  watermark?: { inputPath: string; opacity: number; gravity: "southeast" };
}

export interface DecoderOutput {
  kind: "thumb" | "display" | "download";
  relativePath: string;
  mimeType: "image/webp" | "image/jpeg";
  width: number;
  height: number;
  byteSize: number;
  sha256: string;
  colorSpace: "srgb";
  upscaled: false;
  publicMetadataKeys: readonly [];
}

export type DecodeResultV1 =
  | { schemaVersion: 1; status: "ok"; detectedFormat: DetectedMediaFormat; processingSource: ProcessingSource; width: number; height: number; outputs: readonly [DecoderOutput, DecoderOutput, DecoderOutput] }
  | { schemaVersion: 1; status: "failed" | "unsupported" | "quarantined"; errorCode: string; safeSummary: string };
export type DecodeSuccess = Extract<DecodeResultV1, { status: "ok" }>;
export interface MediaFailure { kind: "transient" | "failed" | "unsupported" | "quarantined"; errorCode: string; safeSummary: string }
export function mediaFailureFromDecodeResult(result: Exclude<DecodeResultV1, { status: "ok" }>): MediaFailure;

export interface MediaJobLease {
  jobId: string;
  photoId: string;
  eventId: string;
  workerId: string;
  queue: MediaQueue;
  generation: bigint;
  attempt: number;
  photoDeletionGeneration: bigint;
  storageConfigVersionId: string;
  frozenObject: ExactObjectVersion;
  leaseExpiresAt: Date;
  decoderImageDigest: string;
}

export interface ReserveMediaAttemptObjectInput {
  eventId: string;
  photoId: string;
  jobId: string;
  workerId: string;
  generation: bigint;
  attempt: number;
  photoDeletionGeneration: bigint;
  variant: "thumb" | "display" | "download";
  storageConfigVersionId: string;
  bucket: string;
  objectKey: string;
  now: Date;
}

export interface MediaAttemptObjectReservation extends ReserveMediaAttemptObjectInput {
  id: string;
  state: "reserved" | "stored" | "cleanup_pending" | "deleted";
  objectVersionId: string | null;
}
```

```ts
export const DERIVATIVE_SPEC_V1 = [
  { kind: "thumb", format: "webp", longestEdge: 480, quality: 75, watermark: false },
  { kind: "display", format: "webp", longestEdge: 2400, quality: 82, watermark: true },
  { kind: "download", format: "jpeg", longestEdge: 6000, quality: 92, chroma: "4:2:0", progressive: true, watermark: true },
] as const;
```

The TypeScript blocks in this task are the final shapes of upload-owned declarations: edit the existing `DecodeJobManifestV1`, `DecoderOutput`, `DecodeResultV1`, and `MediaJobLease` in place, and extract the existing inline `commitPublishedAttempt()` input as `PublishAttemptInput` while widening only `processingSource` from `"full_decode"` to the already-owned `ProcessingSource`. Do not append parallel declarations or an overload.

Migration `0008_heavy_media.sql` does not recreate the upload plan's job columns, runnable index, uniqueness constraint, status enum, `pre_trash_state`, `trashed_at`, error fields, or base `media_attempt_objects` table. It only adds `queue regular|raw NOT NULL DEFAULT 'regular'` to `media_jobs`, adds `photos.deletion_generation bigint NOT NULL DEFAULT 0` so every attempt is fenced from its first heavy-media write, creates `media_queue_limits(queue PRIMARY KEY, max_active CHECK (max_active > 0))` seeded `{regular: 3, raw: 1}`, and alters the upload-owned `media_attempt_objects` ledger to add `photo_deletion_generation bigint`. Backfill each pre-existing row from its photo while deployment is quiesced, then make the column `NOT NULL`; every new reservation snapshots the locked photo generation. Preserve the upload-owned state check and both unique constraints unchanged. Update `REQUIRED_SCHEMA_VERSION` to `"0008_heavy_media"` and `packages/db/tests/integration/migrations.test.ts` to assert the ordered `0001`–`0008` basenames and prove `0008` upgrades a database already containing the `0005` ledger without duplicate-object errors.

`reserveMediaAttemptObject()` locks the event row first and rejects archived, then locks photo/job, CAS-checks worker lease plus both generations, and commits the exact immutable attempt Key before any OSS request. `markMediaAttemptObjectStored()` locks the reservation and rechecks `workerId + lease generation` plus `photoDeletionGeneration`; it always records the returned version/checksums, but if either fence changed after reservation it atomically uses `cleanup_pending` and returns `cleanup-pending` instead of making the object eligible to publish. A crash after Put but before that call leaves a precise `reserved` Key that the orphan reconciler may recover with exact `HeadObject`; no Bucket/prefix listing is needed.

Leasing locks the selected limit row, counts nonexpired leases for that queue, returns null at capacity, then claims one upload-plan `queued|retry_wait` job with `FOR UPDATE SKIP LOCKED`, `generation = generation + 1`, and CAS updates on both `id` and `generation`. An omitted `queues` preserves the upload worker's existing behavior by defaulting to `['regular']`; RAW worker loops pass `['raw']` explicitly. Preserve every existing `MediaJobLease` field and type (`eventId`, `generation: bigint`, `leaseExpiresAt: Date`, `decoderImageDigest`) while adding `workerId`, `queue`, `photoDeletionGeneration`, and `storageConfigVersionId`. Retain `commitPublishedAttempt()` as the only transaction that activates variants, sets the photo/job to `published`/`succeeded`, and appends `photo.published`. Queue/lease functions remain in `lease-repository.ts`, attempt-ledger persistence lives in `media-attempts.pg.ts`, and the extended publish CAS remains in `variant-publisher.ts`; no route may duplicate them.

- [ ] **Step 4: Apply the migration and run contract, lease, and existing upload tests**

Run: `pnpm db:migrate:test && pnpm vitest run tests/unit/media-contracts.test.ts tests/integration/media-queue-isolation.test.ts tests/integration/media-attempt-ledger.test.ts tests/integration/upload-complete.test.ts`

Expected: PASS; the raw lease limit does not reduce available regular leases, stale generations cannot commit, and every possible attempt Key exists in the ledger before its first OSS write.

- [ ] **Step 5: Commit the contract boundary**

```bash
git add packages/contracts/src/media.ts packages/contracts/src/uploads.ts packages/db/migrations/0008_heavy_media.sql packages/db/src/schema/media.ts packages/db/src/schema/photos.ts packages/db/src/repositories/media-attempts.pg.ts packages/db/src/index.ts apps/web/src/server/composition.ts packages/db/tests/integration/migrations.test.ts apps/worker/src/media/lease-repository.ts apps/worker/src/media/variant-publisher.ts tests/unit/media-contracts.test.ts tests/integration/media-queue-isolation.test.ts tests/integration/media-attempt-ledger.test.ts
git commit -m "feat: define heavy media contracts and queue fencing"
```

### Task 2: Enforce the Decoder Sandbox Boundary

**Files:**
- Modify: `package.json`
- Modify: `pnpm-lock.yaml`
- Modify: `apps/decoder-sandbox/Dockerfile`
- Modify: `apps/decoder-sandbox/package.json`
- Modify: `apps/decoder-sandbox/tsconfig.json`
- Modify: `apps/decoder-sandbox/src/main.ts`
- Modify: `apps/decoder-sandbox/src/probe.ts`
- Modify: `apps/decoder-sandbox/src/metadata-audit.ts`
- Modify: `infra/decoder/seccomp.json`
- Modify: `apps/worker/src/media/decoder-runner.ts`
- Test: `tests/integration/decoder-sandbox.test.ts`
- Modify: `tests/security/decoder-isolation.test.ts`

**Interfaces:**
- Consumes: `DecodeJobManifestV1` and `DecodeResultV1` from Task 1.
- Produces: `PreparedDecoderTask`, `prepareDecoderTask(input)`, `runDecoderSandbox(task, signal): Promise<DecodeResultV1>`, and an OCI image labeled with exact libvips/libheif/LibRaw/ExifTool versions and source hashes.

- [ ] **Step 1: Write failing sandbox isolation tests**

```ts
it("runs without network, root, writable root, or inherited cloud secrets", async () => {
  const probe = await runIsolationProbe({
    env: { OSS_ACCESS_KEY_SECRET: "must-not-cross-boundary" },
    network: "none", readOnly: true, user: "65532:65532", noNewPrivileges: true,
  });
  expect(probe.uid).toBe(65532);
  expect(probe.networkReachable).toBe(false);
  expect(probe.rootWritable).toBe(false);
  expect(probe.visibleEnv).not.toContain("OSS_ACCESS_KEY_SECRET");
  expect(probe.openFileLimit).toBe(256);
});

it("kills only the decoder on wall-clock or memory exhaustion", async () => {
  await expect(runMaliciousFixture("infinite-decode.bin", { wallMs: 1000 })).resolves.toMatchObject({ status: "quarantined", errorCode: "DECODE_TIMEOUT" });
  expect(await workerHealth()).toMatchObject({ alive: true });
});

it("mounts one read-only input, one read-only manifest, and a quota-limited output", async () => {
  const task = await prepareDecoderTask(validPreparedInput());
  const invocation = await inspectSandboxInvocation(task);
  expect(invocation.mounts).toEqual([
    expect.objectContaining({ target: "/input", readOnly: true }),
    expect.objectContaining({ target: "/job", readOnly: true }),
    expect.objectContaining({ target: "/output", readOnly: false }),
  ]);
  expect(await projectQuotaBytes(task.hostOutputDir)).toBe(task.scratchBytes);
});
```

- [ ] **Step 2: Run the security suite and confirm it fails before the image exists**

Run:

```bash
pnpm test:integration -- tests/integration/decoder-sandbox.test.ts
pnpm test:security -- tests/security/decoder-isolation.test.ts
```

Expected: FAIL because the upload plan's standard-image container/runner does not yet enforce the heavy-media wall clocks, project-quota scratch mount, hardened seccomp profile, or pinned HEIF/RAW libraries.

- [ ] **Step 3: Build a fixed non-root image and a runner that rejects unsafe manifests**

Use build arguments `LIBVIPS_VERSION=8.17.2`, `LIBHEIF_VERSION=1.22.0`, `LIBRAW_VERSION=0.21.4`, and `EXIFTOOL_VERSION=13.36`. Download the libvips and libheif GitHub release archives, `https://www.libraw.org/data/LibRaw-0.21.4.tar.gz`, and `https://cpan.metacpan.org/authors/id/E/EX/EXIFTOOL/Image-ExifTool-13.36.tar.gz`; validate these hard-coded SHA-256 values before extraction: libvips `57ea0ec4f30ea04748c9e8eec5415e7c9ac7cafe6822e4788fc110376a1d224a`, libheif `8bd20cfa3201997b8f63266cddfabea2e1481467d7f992e6a2595e0bec691fc2`, LibRaw `6be43f19397e43214ff56aab056bf3ff4925ca14012ce5a1538a172406a09e63`, and ExifTool `328a4a365db7d1051322897138a0665c405107e53f829d8d50ccf43b328e8c28`. Compile in the builder stage and copy only runtime libraries and the bundled decoder into the final image. Set `USER 65532:65532`, `WORKDIR /work`, and `ENTRYPOINT ["node", "/app/main.js"]`.

```ts
export interface PreparedDecoderTask {
  manifest: DecodeJobManifestV1;
  hostInputDir: string;
  hostManifestDir: string;
  hostOutputDir: string;
  scratchBytes: number;
}

export async function prepareDecoderTask(input: { taskRoot: string; localSourcePath: string; manifest: DecodeJobManifestV1 }): Promise<PreparedDecoderTask> {
  const hostInputDir = await copyOneRegularFileIntoEmptyDirectory(input.localSourcePath, `${input.taskRoot}/input`, "source");
  const hostManifestDir = await writeExclusiveJson(`${input.taskRoot}/job`, "manifest.json", input.manifest);
  const scratchBytes = Math.min(input.manifest.sourceBytes * 2, 2 * 1024 ** 3);
  const hostOutputDir = await createProjectQuotaDirectory(`${input.taskRoot}/output`, scratchBytes);
  return { manifest: input.manifest, hostInputDir, hostManifestDir, hostOutputDir, scratchBytes };
}

export async function runPreparedDecoderSandbox(task: PreparedDecoderTask, signal: AbortSignal): Promise<DecodeResultV1> {
  assertLocalAbsolutePath(task.manifest.inputPath, "/input");
  assertLocalAbsolutePath(task.manifest.outputDir, "/output");
  return runOciJson<DecodeResultV1>({
    image: requiredEnv("DECODER_IMAGE_DIGEST"),
    args: ["--manifest", "/job/manifest.json"],
    network: "none", readOnlyRoot: true, user: "65532:65532",
    noNewPrivileges: true, seccompPath: "/etc/photo-live/decoder-seccomp.json",
    cpuCount: 2, memoryBytes: 2 * 1024 ** 3, pids: 64, openFiles: 256,
    mounts: [
      { source: task.hostInputDir, target: "/input", readOnly: true },
      { source: task.hostManifestDir, target: "/job", readOnly: true },
      { source: task.hostOutputDir, target: "/output", readOnly: false },
    ],
    env: { PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8" },
    signal, timeoutMs: task.manifest.queue === "raw" ? 180_000 : 60_000,
  });
}
```

Keep the upload plan's exported `runDecoderSandbox(manifest, signal)` as the public worker entry point; it prepares the task root and delegates to `runPreparedDecoderSandbox()`. The seccomp profile must default to `SCMP_ACT_ERRNO` and allow only the syscalls demonstrated by the decoder test trace; explicitly deny socket creation, mount, ptrace, keyring, namespace creation, and kernel module operations. The manifest parser rejects unknown keys, URL inputs, `..`, symlinks, more than one source file, and output paths outside the empty output mount. Production startup verifies that the task-volume filesystem supports enforced XFS/ext4 project quotas; if quota setup fails, worker readiness fails and no untrusted job starts. The worker removes the entire task root after validating/uploading outputs, including every failure/cancellation path.

- [ ] **Step 4: Build, inspect, and run the decoder security tests on Linux**

Run:

```bash
pnpm decoder:build
pnpm decoder:inspect
pnpm test:integration -- tests/integration/decoder-sandbox.test.ts
pnpm test:security -- tests/security/decoder-isolation.test.ts
```

Expected: PASS; `decoder:inspect` reports user `65532`, a content digest rather than a mutable tag, no network, a read-only root, and the four pinned decoder versions.

- [ ] **Step 5: Commit the isolation boundary**

```bash
git add package.json pnpm-lock.yaml apps/decoder-sandbox/Dockerfile apps/decoder-sandbox/package.json apps/decoder-sandbox/tsconfig.json apps/decoder-sandbox/src/main.ts apps/decoder-sandbox/src/probe.ts apps/decoder-sandbox/src/metadata-audit.ts apps/worker/src/media/decoder-runner.ts infra/decoder/seccomp.json tests/security/decoder-isolation.test.ts tests/integration/decoder-sandbox.test.ts
git commit -m "feat: isolate untrusted media decoding"
```

### Task 3: Decode HEIC, TIFF, and Every Declared RAW Family

**Files:**
- Modify: `apps/decoder-sandbox/src/derive.ts`
- Modify: `apps/decoder-sandbox/src/probe.ts`
- Create: `apps/decoder-sandbox/src/heavy-decode.ts`
- Modify: `apps/decoder-sandbox/src/main.ts`
- Modify: `apps/worker/src/media/result-validator.ts`
- Modify: `apps/worker/src/media/orchestrator.ts`
- Modify: `apps/worker/src/media/lease-repository.ts`
- Modify: `apps/worker/src/media/variant-publisher.ts`
- Modify: `tests/integration/media-attempt-ledger.test.ts`
- Create: `scripts/media/import-acceptance-corpus.ts`
- Create: `scripts/media/verify-acceptance-corpus.ts`
- Modify: `package.json`
- Create: `tests/fixtures/media/manifest.schema.json`
- Test: `tests/integration/decoder-format-matrix.test.ts`

**Interfaces:**
- Consumes: the sandbox runner from Task 2 and `DERIVATIVE_SPEC_V1` from Task 1.
- Produces: `probeSource(path, limits)`, `decodeHeavySource(probe)`, `renderDerivatives(decoded, spec, watermark)`, `auditPublicOutput(path)`, `validateDecoderSuccess(result, outputDir)`, `uploadLedgeredAttemptVariants(lease, result, now)`, and `applyDecodeResult(lease, result, now)`.

- [ ] **Step 1: Write the failing format matrix and metadata tests**

```ts
const required = ["jpeg", "png", "webp", "heic", "heif", "tiff", "cr2", "cr3", "nef", "nrw", "arw", "dng", "raf", "orf", "rw2"] as const;

it.each(required)("decodes a known-good %s sample into clean derivatives", async (format) => {
  const sample = await acceptanceCorpus.require(format);
  const result = await decodeFixture(sample);
  if (result.status !== "ok") throw new Error(`expected ${format} to decode, got ${result.status}`);
  expect(result.outputs.map((item) => item.kind).sort()).toEqual(["display", "download", "thumb"]);
  for (const output of result.outputs) {
    expect(output.colorSpace).toBe("srgb");
    expect(output.upscaled).toBe(false);
    expect(output.publicMetadataKeys).toEqual([]);
  }
});

it("uses only a sufficiently large embedded RAW preview", async () => {
  expect(await decodeFixture(await acceptanceCorpus.require("raw-full-decode-fails-preview-2400"))).toMatchObject({ status: "ok", processingSource: "embedded_preview" });
  expect(await decodeFixture(await acceptanceCorpus.require("raw-full-decode-fails-preview-1600"))).toMatchObject({ status: "unsupported", errorCode: "RAW_PREVIEW_TOO_SMALL" });
});

it.each(["spoofed-extension", "truncated", "bad-icc", "pixel-bomb"])("contains %s", async (name) => {
  expect((await decodeFixture(await acceptanceCorpus.require(name))).status).not.toBe("ok");
});

it.each([
  ["unsupported", "unsupported"],
  ["quarantined", "quarantined"],
] as const)("commits %s as terminal photo state %s", async (decoderStatus, photoStatus) => {
  const outcome = await applyDecodeResult(lease, { schemaVersion: 1, status: decoderStatus, errorCode: "SAFE_CODE", safeSummary: "可安全显示的摘要" }, now);
  expect(outcome).toBe("dead");
  expect(await getPhoto(lease.photoId)).toMatchObject({ status: photoStatus });
});

it("preserves the upload worker's four exact delays and dead-letters the fifth failed attempt", async () => {
  const delays = [30, 120, 600, 1800] as const;
  for (const [index, delaySeconds] of delays.entries()) {
    expect(await failCurrentLeaseAndReacquire({ attempt: index + 1, now })).toMatchObject({
      outcome: "retry_wait", availableAt: addSeconds(now, delaySeconds),
    });
  }
  expect(await failCurrentLeaseAndReacquire({ attempt: 5, now })).toMatchObject({ outcome: "dead" });
  expect(await getPhoto(lease.photoId)).toMatchObject({ status: "failed" });
  expect(await getJob(lease.jobId)).toMatchObject({ status: "dead" });
});

it("recovers an acknowledged OSS write whose response was lost without creating a second version", async () => {
  oss.commitThenThrowOnce("display");
  await expect(uploadLedgeredAttemptVariants(lease, validDecode, now)).resolves.not.toBe("fenced");
  expect(await oss.listExactKeyVersions(attemptObjectKey(lease, "display"))).toHaveLength(1);
  expect(await loadAttemptObject(lease.jobId, lease.generation, lease.attempt, "display"))
    .toMatchObject({ state: "stored", objectVersionId: expect.any(String) });
});
```

- [ ] **Step 2: Verify the corpus gate fails and the decoder lacks these routes**

Run: `pnpm media:fixtures:verify && pnpm vitest run tests/integration/decoder-format-matrix.test.ts`

Expected: FAIL until the acceptance corpus has exactly one licensed known-good sample for every required key and both RAW fallback cases.

- [ ] **Step 3: Import a reproducible acceptance corpus and implement the decode pipeline**

`media:fixtures:import` must accept `--source-dir`, copy only the exact required filenames into an external non-web-served test volume, calculate SHA-256/bytes/magic/dimensions/license/source for `corpus.lock.json`, and refuse missing, duplicate, symlinked, or world-writable inputs. The required names are `sample.jpeg`, `sample.png`, `sample.webp`, `sample.heic`, `sample.heif`, `sample.tiff`, `canon.cr2`, `canon.cr3`, `nikon.nef`, `nikon.nrw`, `sony.arw`, `adobe.dng`, `fujifilm.raf`, `olympus.orf`, `panasonic.rw2`, `raw-preview-2400.dng`, `raw-preview-1600.dng`, `spoofed-extension.jpg`, `truncated.cr3`, `bad-icc.tiff`, and `pixel-bomb.png`. Use team-owned files or CC0 samples from raw.pixls.us; record the upstream data commit `2df1dedc31a5b350c51489f4b8053b78b48a2664` and per-file source URL in the lock.

In this implementation step, add root scripts `media:fixtures:import` and `media:fixtures:verify` that execute these two exact TypeScript entry points; they accept the external corpus path through arguments/environment and never copy licensed RAW files into a web-served or Git-tracked fixture directory.

Decode order is: magic/probe → decoded-pixel cap → orientation → full decode → RAW embedded-preview fallback → ICC-to-sRGB → optional watermark → fixed derivatives → metadata strip → reopen and audit every output. A process exit, malformed result JSON, undeclared output, symlink, wrong magic, oversized output, residual EXIF/XMP/IPTC, GPS, or serial number converts the attempt to `quarantined`; no output is uploaded. Extend the upload-owned `recordMediaJobFailure()` in place: deterministic `failed`, `unsupported`, and `quarantined` results atomically set the matching photo terminal state and the existing job terminal state `dead`; only `kind: "transient"` uses the upload worker's schedule `[30s, 120s, 600s, 1800s]`, with attempts one through four in its existing `retry_wait` state at `availableAt` and attempt five setting photo `failed` and job `dead`. Every transition CAS-matches `jobId + generation`, stores only stable `errorCode`/`safeSummary`, and removes local attempt output before releasing the lease.

For each derivative, reserve its exact attempt Key in PostgreSQL first. `putOrRecoverReservedAttemptObject()` Heads that one Key: if an earlier crashed write exists, record its exact version/checksums instead of writing a new version; if it is absent, Put once with SDK retries disabled and record the returned version. After any ambiguous transport failure, Head and validate that exact Key until it is observed or absence is conclusively established; never blindly repeat Put and create an unrecorded version. Never rely on forbid-overwrite in a versioned Bucket. A checksum mismatch quarantines the attempt and leaves the recorded object cleanup-pending.

```ts
export async function validateDecoderSuccess(result: DecodeSuccess, outputDir: string): Promise<ValidatedDecodeSuccess> {
  const expected = new Set(["thumb", "display", "download"]);
  for (const output of result.outputs) {
    if (!expected.delete(output.kind)) throw new UnsafeDecoderOutput("UNDECLARED_OR_DUPLICATE_VARIANT");
    await assertRegularFileInside(outputDir, output.relativePath);
    await assertVariantMagicAndBounds(output);
    await assertNoPublicMetadata(output);
  }
  if (expected.size !== 0) throw new UnsafeDecoderOutput("MISSING_VARIANT");
  return result;
}

export async function uploadLedgeredAttemptVariants(
  lease: MediaJobLease,
  result: ValidatedDecodeSuccess,
  now: Date,
): Promise<readonly PublishedVariantInput[] | "fenced"> {
  const variants: PublishedVariantInput[] = [];
  for (const output of result.outputs) {
    const reserved = await db.withTransaction((tx) => reserveMediaAttemptObject(tx, {
      eventId: lease.eventId, photoId: lease.photoId, jobId: lease.jobId, workerId: lease.workerId,
      generation: lease.generation, attempt: lease.attempt,
      photoDeletionGeneration: lease.photoDeletionGeneration, variant: output.kind,
      storageConfigVersionId: lease.storageConfigVersionId,
      bucket: publishBucket(lease.storageConfigVersionId),
      objectKey: attemptObjectKey(lease, output.kind), now,
    }));
    if (reserved.status === "fenced") return "fenced";
    const stored = await putOrRecoverReservedAttemptObject(reserved.reservation, output);
    const state = await db.withTransaction((tx) => markMediaAttemptObjectStored(tx, {
      reservationId: reserved.reservation.id, objectVersionId: stored.versionId,
      byteSize: stored.byteSize, crc64: stored.crc64, etag: stored.etag, now,
    }));
    if (state === "cleanup-pending") return "fenced";
    variants.push(toPublishedVariantInput(reserved.reservation, stored, output));
  }
  return variants;
}

export async function applyDecodeResult(lease: MediaJobLease, result: DecodeResultV1, now: Date): Promise<"committed" | "retry_wait" | "dead" | "stale"> {
  if (result.status === "ok") {
    const valid = await validateDecoderSuccess(result, leaseOutputDir(lease));
    const variants = await uploadLedgeredAttemptVariants(lease, valid, now);
    if (variants === "fenced") return "stale";
    try {
      await db.withTransaction((tx) => commitPublishedAttempt(tx, {
        jobId: lease.jobId, photoId: lease.photoId, generation: lease.generation,
        attempt: lease.attempt, sourceWidth: valid.width,
        sourceHeight: valid.height, processingSource: valid.processingSource,
        variants, publishedAt: now,
      }));
      return "committed";
    } catch (error) {
      if (isDomainError(error, "STALE_MEDIA_LEASE")) return "stale";
      throw error;
    }
  }
  return recordMediaJobFailure({ jobId: lease.jobId, generation: lease.generation, error: mediaFailureFromDecodeResult(result), now });
}
```

- [ ] **Step 4: Run matrix, malicious fixture, and derivative snapshot tests**

Run: `pnpm media:fixtures:verify && pnpm vitest run tests/integration/decoder-format-matrix.test.ts tests/integration/decoder-sandbox.test.ts tests/integration/media-attempt-ledger.test.ts`

Expected: PASS for every declared family; invalid inputs fail per file without crashing the worker, and public outputs contain no prohibited metadata.

- [ ] **Step 5: Commit the complete format pipeline**

```bash
git add apps/decoder-sandbox/src/derive.ts apps/decoder-sandbox/src/probe.ts apps/decoder-sandbox/src/heavy-decode.ts apps/decoder-sandbox/src/main.ts apps/worker/src/media/result-validator.ts apps/worker/src/media/orchestrator.ts apps/worker/src/media/lease-repository.ts apps/worker/src/media/variant-publisher.ts scripts/media/import-acceptance-corpus.ts scripts/media/verify-acceptance-corpus.ts package.json tests/fixtures/media/manifest.schema.json tests/integration/decoder-format-matrix.test.ts tests/integration/media-attempt-ledger.test.ts
git commit -m "feat: process heic tiff and raw media safely"
```

### Task 4: Add Multipart Upload and Fingerprint-Safe Resume

**Files:**
- Create: `apps/web/src/features/uploader/file-fingerprint.ts`
- Create: `apps/web/src/features/uploader/checkpoint-store.ts`
- Create: `apps/web/src/features/uploader/multipart-client.ts`
- Modify: `apps/web/src/features/uploader/SimpleUploadQueue.tsx`
- Modify: `apps/web/src/features/uploader/upload-types.ts`
- Modify: `apps/web/src/server/uploads/upload-session-service.ts`
- Modify: `apps/web/src/server/uploads/upload-ticket-service.ts`
- Modify: `apps/web/src/server/uploads/upload-completion-service.ts`
- Create: `apps/web/src/app/api/uploads/[uploadId]/multipart/route.ts`
- Create: `apps/web/src/server/uploads/multipart-upload-service.ts`
- Modify: `packages/db/src/schema/uploads.ts`
- Create: `packages/db/migrations/0009_multipart_upload.sql`
- Modify: `packages/db/src/repositories/uploads.pg.ts`
- Modify: `apps/web/src/server/composition.ts`
- Modify: `packages/db/tests/integration/migrations.test.ts`
- Modify: `packages/contracts/src/uploads.ts`
- Create: `packages/oss/src/multipart.ts`
- Modify: `packages/oss/src/index.ts`
- Test: `tests/unit/file-fingerprint.test.ts`
- Test: `tests/unit/checkpoint-store.test.ts`
- Test: `tests/integration/multipart-resume.test.ts`
- Modify: `tests/integration/upload-complete.test.ts`
- Test: `apps/web/tests/e2e/large-upload.spec.ts`

**Interfaces:**
- Consumes: upload batch/ticket APIs, `TemporaryOssCredentials`, and `UploadTicketView` from the upload-pipeline plan.
- Produces: `fingerprintFile(file)`, `IndexedDbCheckpointStore`, `openOwnedMultipartUpload(input)`, `uploadTicketFile(input)`, `resumeMultipartUpload(input)`, and `UploadProgress`.

Extend the upload-owned `UploadRulesDto.acceptedMimeTypes` and file-input `accept` value from the same canonical media registry used by `classifyDeclaredExtension()`, covering HEIC/HEIF, TIFF, and every declared RAW family in addition to JPEG/PNG/WebP. Keep magic/probe validation authoritative; these MIME/extension hints only control selection and declaration.

```ts
export interface FileDeclaration {
  clientFileId: string;
  originalName: string;
  declaredMime: string;
  byteSize: number;
  lastModified: number;
}
export interface UploadTicketView {
  uploadPublicId: string;
  clientFileId: string;
  status: UploadTicketStatus;
  bucket: string;
  endpoint: string;
  region: string;
  objectKey: string;
  acceptUntil: string;
  credentials: TemporaryOssCredentials;
  callback: OssCallbackParameters;
  multipartUploadId: string | null;
  uploadMode: "simple" | "multipart";
}
export function fingerprintFile(file: File): Promise<FileFingerprintV1>;
export function openOwnedMultipartUpload(input: { sessionDigest: string; uploadPublicId: string; now: Date }): Promise<{ ossMultipartUploadId: string; objectKey: string }>;
export function uploadTicketFile(input: { file: File; ticket: UploadTicketView; checkpointStore: CheckpointStore; port: MultipartPort; refreshCredentials: () => Promise<TemporaryOssCredentials>; onProgress: (value: UploadProgress) => void; signal: AbortSignal }): Promise<{ etag: string; ossMultipartUploadId?: string }>;
export function resumeMultipartUpload(input: { file: File; ticket: UploadTicketView; checkpoint: MultipartCheckpointV1; checkpointStore: CheckpointStore; port: MultipartPort; refreshCredentials: () => Promise<TemporaryOssCredentials>; onProgress: (value: UploadProgress) => void; signal: AbortSignal }): Promise<{ etag: string; ossMultipartUploadId: string }>;
```

- [ ] **Step 1: Write failing fingerprint, checkpoint, and missing-part resume tests**

```ts
it("binds a checkpoint to size, mtime, and first/last MiB", async () => {
  const first = fakeFile({ size: 24 * MiB, lastModified: 10, head: "A", tail: "Z" });
  const changed = fakeFile({ size: 24 * MiB, lastModified: 10, head: "A", tail: "Y" });
  expect((await fingerprintFile(first)).digest).not.toBe((await fingerprintFile(changed)).digest);
});

it("resumes only missing 8 MiB parts with concurrency three", async () => {
  const port = new FakeMultipartPort({ completedParts: [{ partNumber: 1, etag: "one" }] });
  await resumeMultipartUpload({ file: fakeFile({ size: 25 * MiB }), ticket, port, checkpointStore, refreshCredentials, signal });
  expect(port.uploadedPartNumbers).toEqual([2, 3, 4]);
  expect(port.maxConcurrentUploads).toBe(3);
});

it("persists a server-opened multipart upload before returning it", async () => {
  const opened = await openOwnedMultipartUpload({ sessionDigest, uploadPublicId: ticket.publicId, now });
  expect(await loadRecordedMultipart(ticket.id)).toEqual({ ossMultipartUploadId: opened.ossMultipartUploadId, objectKey: ticket.objectKey });
  expect(await openOwnedMultipartUpload({ sessionDigest, uploadPublicId: ticket.publicId, now })).toEqual(opened);
});

it("immediately aborts the exact OSS upload when durable ownership cannot be saved", async () => {
  uploads.failNextMultipartInsert();
  await expect(openOwnedMultipartUpload({ sessionDigest, uploadPublicId: ticket.publicId, now }))
    .rejects.toMatchObject({ code: "MULTIPART_PERSIST_FAILED" });
  expect(oss.abortCalls).toEqual([{ bucket: ticket.bucket, key: ticket.objectKey, uploadId: oss.lastInitiatedUploadId }]);
});

it("discards a checkpoint when the selected file fingerprint differs", async () => {
  await checkpointStore.save(checkpointFor("ticket-1", "old-digest"));
  await expect(uploadTicketFile(inputFor("ticket-1", fakeFile({ tail: "new" })))).rejects.toMatchObject({ code: "FILE_FINGERPRINT_CHANGED" });
  expect(await checkpointStore.load("ticket-1")).toBeNull();
});

it.each([
  [19_999_999, "simple"],
  [20_000_000, "multipart"],
  [500_000_000, "multipart"],
] as const)("uses decimal business threshold for %d bytes", async (byteSize, expectedMode) => {
  expect(await selectUploadMode(byteSize)).toBe(expectedMode);
});

it.each(["sample.heic", "sample.tiff", "canon.cr3", "nikon.nef", "sony.arw"])("tickets declared heavy input %s without trusting MIME", async (originalName) => {
  const result = await issueUploadTickets(declarationFor({ originalName, declaredMime: "application/octet-stream", byteSize: 30_000_000 }));
  expect(result.results[0]).toMatchObject({ ok: true, ticket: { uploadMode: "multipart" } });
});

it.each([
  ["sample.heic", "regular"],
  ["sample.tiff", "regular"],
  ["canon.cr3", "raw"],
  ["nikon.nef", "raw"],
] as const)("completes %s into the isolated %s queue", async (originalName, queue) => {
  const ticket = await seedUploadedHeavyTicket({ originalName });
  await completeOwnedUpload({ sessionDigest: ticket.sessionDigest, uploadPublicId: ticket.publicId, now });
  expect(await loadJobForTicket(ticket.id)).toMatchObject({ status: "queued", queue });
});
```

- [ ] **Step 2: Run focused browser tests and confirm they fail**

Run: `pnpm vitest run tests/unit/file-fingerprint.test.ts tests/unit/checkpoint-store.test.ts tests/integration/multipart-resume.test.ts`

Expected: FAIL because fingerprinting, IndexedDB schema, decimal multipart selection, and heavy-format ticket declarations are absent.

- [ ] **Step 3: Implement deterministic fingerprinting, checkpoint storage, and resume**

```ts
export interface FileFingerprintV1 {
  algorithm: "sha256-size-mtime-head-tail-v1";
  size: number;
  lastModified: number;
  digest: string;
}

export interface MultipartCheckpointV1 {
  schemaVersion: 1;
  uploadPublicId: string;
  ossMultipartUploadId: string;
  objectKey: string;
  fingerprint: FileFingerprintV1;
  completedParts: readonly { partNumber: number; etag: string; size: number }[];
  updatedAt: string;
}
```

Migration `0009_multipart_upload.sql` creates `upload_multipart_attempts(id, ticket_id, storage_config_version_id, bucket, object_key, oss_upload_id, status, opened_at, completed_at, abort_requested_at, aborted_at, last_error_code)`. Constrain status to `active|completed|abort_pending|aborted`, make `(storage_config_version_id, bucket, object_key, oss_upload_id)` unique, and create a partial unique index on `ticket_id WHERE status = 'active'`. Update `REQUIRED_SCHEMA_VERSION` to `"0009_multipart_upload"` and the ordered migration inventory test through `0009`. This table is both the ownership record and durable abort queue; never keep the only uploadId in IndexedDB. Hash the UTF-8 encoded size and lastModified plus at most the first and last 1 MiB with Web Crypto SHA-256. Store no STS credential, signed URL, session token, or permanent secret in IndexedDB. The checkpoint's `uploadPublicId` is the browser-visible ticket identifier; never expose or require the database `ticket_id`. Define `SIMPLE_PUT_THRESHOLD_BYTES = 20_000_000`, `DEFAULT_FILE_LIMIT_BYTES = 500_000_000`, and `MAX_FILE_LIMIT_BYTES = 5_000_000_000`; only the part and fingerprint window use `MiB = 1_048_576`. Below the decimal threshold call simple Put. At or above it, call `openOwnedMultipartUpload`: lock and authorize the session/ticket, return the existing active uploadId idempotently or call OSS InitiateMultipartUpload for the stored exact Key, persist an active attempt, and abort it immediately if persistence fails. The browser resumes that recorded upload with 8 MiB parts and a three-slot semaphore; reconcile local parts with OSS `ListParts`, reject any Key/uploadId mismatch, save after each ETag, and call complete only when byte ranges cover the file exactly once. Each file owns its retry and cancellation state; one failure does not stop siblings.

Widen the upload plan's browser/server declaration union to every format in Global Constraints and allow empty or `application/octet-stream` declared MIME for RAW; the server still requires a recognized normalized basename suffix for preflight but treats it only as a declaration. The decoder's magic/probe is authoritative and may return unsupported/quarantined for a spoof. Return `uploadMode: "simple" | "multipart"` on `UploadTicketView`, update `SimpleUploadQueue` to choose the multipart client, and retain independent per-file errors so one heavy file never cancels siblings. Extend `completeOwnedUpload()` in place so its original exactly-once photo/job transaction stores the Task 1 classification (`HEIC/HEIF/TIFF → regular`, declared RAW families → `raw`); do not insert a second media job or create a separate completion service.

- [ ] **Step 4: Run unit, integration, and a 500 MB browser smoke test**

Run: `pnpm db:migrate:test && pnpm vitest run tests/unit/file-fingerprint.test.ts tests/unit/checkpoint-store.test.ts tests/integration/multipart-resume.test.ts tests/integration/upload-complete.test.ts && pnpm playwright test apps/web/tests/e2e/large-upload.spec.ts --grep "500 MB resume"`

Expected: PASS; a page reload uploads only missing parts and never restores another device/session's batch.

- [ ] **Step 5: Commit resumable uploads**

```bash
git add apps/web/src/features/uploader/file-fingerprint.ts apps/web/src/features/uploader/checkpoint-store.ts apps/web/src/features/uploader/multipart-client.ts apps/web/src/features/uploader/SimpleUploadQueue.tsx apps/web/src/features/uploader/upload-types.ts apps/web/src/server/uploads/upload-session-service.ts apps/web/src/server/uploads/upload-ticket-service.ts apps/web/src/server/uploads/upload-completion-service.ts apps/web/src/server/uploads/multipart-upload-service.ts apps/web/src/app/api/uploads/\[uploadId\]/multipart/route.ts apps/web/src/server/composition.ts packages/contracts/src/uploads.ts packages/db/src/schema/uploads.ts packages/db/migrations/0009_multipart_upload.sql packages/db/src/repositories/uploads.pg.ts packages/db/tests/integration/migrations.test.ts packages/oss/src/multipart.ts packages/oss/src/index.ts tests/unit/file-fingerprint.test.ts tests/unit/checkpoint-store.test.ts tests/integration/multipart-resume.test.ts tests/integration/upload-complete.test.ts apps/web/tests/e2e/large-upload.spec.ts
git commit -m "feat: resume large oss uploads safely"
```

### Task 5: Refresh STS, Drain Rotated Sessions, and Cancel Emergencies

**Files:**
- Modify: `apps/web/src/app/api/uploads/[uploadId]/credentials/route.ts`
- Modify: `apps/web/src/app/api/uploads/[uploadId]/complete/route.ts`
- Modify: `apps/web/src/features/uploader/multipart-client.ts`
- Create: `apps/web/src/app/api/admin/events/[eventId]/uploads/emergency-cancel/route.ts`
- Modify: `apps/web/src/server/uploads/upload-ticket-service.ts`
- Modify: `apps/web/src/server/uploads/upload-completion-service.ts`
- Create: `apps/worker/src/cleanup/multipart-reconciler.ts`
- Modify: `packages/db/src/repositories/uploads.pg.ts`
- Test: `tests/integration/upload-session-draining.test.ts`
- Test: `tests/integration/emergency-cancel.test.ts`

**Interfaces:**
- Consumes: `UploadSessionState`, ticket ownership, token rotation, STS issuer, the upload plan's `refreshTicketCredentials(input): Promise<ExactUploadGrant>` and `completeOwnedUpload(input): Promise<CompletedUpload>`, and audit transaction services.
- Produces: the multipart-aware implementation of the existing `refreshTicketCredentials()` and `completeOwnedUpload()` services plus `emergencyCancelEventUploads()` and `abortRecordedMultipartUploads()`.

- [ ] **Step 1: Write failing state/expiry/ownership tests**

```ts
it("allows draining sessions to finish owned tickets but not create new ones", async () => {
  const ticket = await issueTicket(activeSession, { acceptUntil: plusHours(now, 2) });
  await rotateUploadToken({
    eventId,
    origin,
    tokenExpiresAt: plusDays(now, 7),
    actor: admin,
    now,
  });
  await expect(createBatch(activeSession)).rejects.toMatchObject({ code: "SESSION_DRAINING" });
  await expect(refreshTicketCredentials({ sessionDigest: activeSession.digest, uploadPublicId: ticket.publicId, now: plusMinutes(now, 20) }))
    .resolves.toMatchObject({ credentials: { durationSeconds: 900 } });
  await expect(completeOwnedUpload({ sessionDigest: activeSession.digest, uploadPublicId: ticket.publicId, now }))
    .resolves.toMatchObject({ photoStatus: "processing" });
});

it("rejects refresh and complete immediately after emergency cancellation", async () => {
  const ticket = await issueMultipartTicket();
  await emergencyCancelEventUploads({ actor: owner, eventId, confirmation: event.name, now });
  await expect(refreshTicketCredentials({ sessionDigest: ticket.sessionDigest, uploadPublicId: ticket.publicId, now }))
    .rejects.toMatchObject({ code: "SESSION_REVOKED" });
  await expect(completeOwnedUpload({ sessionDigest: ticket.sessionDigest, uploadPublicId: ticket.publicId, now }))
    .rejects.toMatchObject({ code: "TICKET_ABORTED" });
  expect(await getMultipartAttempt(ticket.ossMultipartUploadId)).toMatchObject({ status: "abort_pending" });
});

it.each([
  [regularUser, event.name, "FORBIDDEN"],
  [admin, `${event.name}-wrong`, "EMERGENCY_CONFIRMATION_MISMATCH"],
] as const)("rejects unauthorized or mismatched emergency cancellation", async (actor, confirmation, code) => {
  await expect(emergencyCancelEventUploads({ actor, eventId, confirmation, now })).rejects.toMatchObject({ code });
  expect(await loadUploadSession(session.id)).toMatchObject({ state: "active" });
  expect(await countAuditActions("event.uploads.emergency_cancelled")).toBe(0);
});

it("issues only exact-Key upload actions for refreshed browser credentials", async () => {
  const grant = await refreshTicketCredentials({ sessionDigest: activeSession.digest, uploadPublicId: ticket.publicId, now });
  expect(sts.lastSessionPolicy).toEqual(buildExactUploadSessionPolicy({
    bucket: ticket.bucket,
    key: ticket.objectKey,
  }));
  await expect(ossWith(grant.credentials).listMultipartUploads(ticket.bucket)).rejects.toMatchObject({ code: "AccessDenied" });
  await expect(ossWith(grant.credentials).getObject(ticket.objectKey)).rejects.toMatchObject({ code: "AccessDenied" });
  await expect(ossWith(grant.credentials).deleteObject(ticket.objectKey)).rejects.toMatchObject({ code: "AccessDenied" });
});
```

- [ ] **Step 2: Run the state integration tests and verify failure**

Run: `pnpm vitest run tests/integration/upload-session-draining.test.ts tests/integration/emergency-cancel.test.ts`

Expected: FAIL because refresh does not yet distinguish draining from revoked and emergency aborts are not durable.

- [ ] **Step 3: Implement row-locked refresh, idempotent complete, and durable abort records**

Within one transaction, lock session and ticket, validate matching `sessionId`, Key, event, `acceptUntil`, and nonterminal state, then extend session/cookie expiry to at least `acceptUntil + 10 minutes`. Issue 900-second STS for only the stored exact Key with exactly `oss:PutObject`, `oss:ListParts`, and `oss:AbortMultipartUpload`; this covers UploadPart/Complete but forbids Get/Delete/ListObjects/ListMultipartUploads and every other Key. Refresh at 180 seconds remaining; never mint a new ticket. Emergency cancel uses the foundation `events:manage` permission (owner and regular administrator), requires a confirmation payload containing the event name, changes all event upload sessions to revoked, changes issued/uploading tickets to aborted, changes every active `upload_multipart_attempt` to `abort_pending`, and writes the audit row in the same transaction. The reconciler claims pending attempts with `FOR UPDATE SKIP LOCKED`, AbortMultipartUpload uses the recorded storage version/Bucket/Key/uploadId, OSS 404 is idempotent success, and transient errors retry with bounded backoff.

```ts
export interface ExactUploadGrant {
  bucket: string;
  key: string;
  endpoint: string;
  region: string;
  credentials: TemporaryOssCredentials;
  callback: OssCallbackParameters;
  sessionExpiresAt: string;
}
export function emergencyCancelEventUploads(input: { actor: AdminPrincipal; eventId: string; confirmation: string; now: Date }): Promise<{ revokedSessions: number; abortedTickets: number; queuedMultipartAborts: number }>;
export function abortRecordedMultipartUploads(input: { workerId: string; now: Date; batchSize: number }): Promise<{ aborted: number; retryScheduled: number }>;
export async function refreshTicketCredentials(input: {
  sessionDigest: string; uploadPublicId: string; now: Date;
}): Promise<ExactUploadGrant> {
  const exact = await db.withTransaction(async (tx) => {
    const owned = await uploads.lockOwnedTicket(tx, input);
    assertRefreshable(owned.session, owned.ticket, input.now);
    const sessionExpiresAt = maxDate(owned.session.expiresAt, addMinutes(owned.ticket.acceptUntil, 10));
    await uploads.extendSession(tx, owned.session.id, sessionExpiresAt);
    return {
      storageConfigVersionId: owned.ticket.storageConfigVersionId,
      bucket: owned.ticket.bucket, key: owned.ticket.objectKey,
      endpoint: owned.ticket.endpoint, region: owned.ticket.region,
      callback: buildOssCallbackParameters(owned.ticket),
      sessionExpiresAt: sessionExpiresAt.toISOString(),
    };
  });
  const { storageConfigVersionId, ...grant } = exact;
  const credentials = await sts.issueExactUpload({
    storageConfigVersionId,
    bucket: grant.bucket,
    key: grant.key,
    durationSeconds: 900,
  });
  return { ...grant, credentials };
}
```

The database transaction returns an immutable exact-Key grant context before the STS network call, so it holds no lock while calling Aliyun. `issueExactUpload()` is the upload-plan adapter whose implementation always delegates to `buildExactUploadSessionPolicy({ bucket, key })`; callers cannot supply or widen an actions array, and the resulting policy is fixed to `oss:PutObject`, `oss:ListParts`, and `oss:AbortMultipartUpload`. The credentials route returns the committed `sessionExpiresAt` and renews the `HttpOnly`, `Secure`, `SameSite=Lax` cookie to that same instant. A response-write failure cannot shorten the database expiry; the next owned request reissues it. `completeOwnedUpload()` retains its upload-plan signature and idempotency while additionally closing the matching multipart row.

- [ ] **Step 4: Run session, complete-idempotency, audit, and abort tests**

Run: `pnpm vitest run tests/integration/upload-session-draining.test.ts tests/integration/emergency-cancel.test.ts tests/integration/upload-complete.test.ts`

Expected: PASS; repeated complete creates one photo/job, and repeated emergency cancel creates no duplicate abort targets.

- [ ] **Step 5: Commit lifecycle-safe continuation and cancellation**

```bash
git add apps/web/src/app/api/uploads/\[uploadId\]/credentials/route.ts apps/web/src/app/api/uploads/\[uploadId\]/complete/route.ts apps/web/src/features/uploader/multipart-client.ts apps/web/src/app/api/admin/events/\[eventId\]/uploads/emergency-cancel/route.ts apps/web/src/server/uploads/upload-ticket-service.ts apps/web/src/server/uploads/upload-completion-service.ts apps/worker/src/cleanup/multipart-reconciler.ts packages/db/src/repositories/uploads.pg.ts tests/integration/upload-session-draining.test.ts tests/integration/emergency-cancel.test.ts
git commit -m "feat: drain and cancel in-flight uploads safely"
```

### Task 6: Add Exact Trash and Restore Semantics

**Files:**
- Create: `packages/db/migrations/0010_photo_deletion.sql`
- Modify: `packages/db/src/schema/photos.ts`
- Create: `packages/db/src/schema/deletion.ts`
- Create: `packages/db/src/repositories/deletion.pg.ts`
- Create: `packages/contracts/src/deletion.ts`
- Modify: `packages/contracts/src/index.ts`
- Modify: `packages/db/src/index.ts`
- Create: `apps/web/src/server/photos/photo-trash-service.ts`
- Modify: `apps/web/src/server/composition.ts`
- Modify: `packages/db/tests/integration/migrations.test.ts`
- Create: `apps/web/src/app/api/admin/events/[eventId]/photos/trash/route.ts`
- Create: `apps/web/src/app/api/admin/events/[eventId]/photos/restore-trash/route.ts`
- Create: `apps/web/src/app/api/admin/photos/[photoId]/delete/route.ts`
- Test: `tests/integration/trash-restore.test.ts`
- Test: `apps/web/tests/e2e/photo-trash.spec.ts`

**Interfaces:**
- Consumes: foundation `AdminPrincipal`, permissions/audit, `lockMutableEvent(tx, eventId)`, upload plan `restorePhotos()` for hidden→published, and `appendEventChange(tx, { eventId, type, photoId }): Promise<{ sequence: bigint }>`; the public-gallery plan reads those committed rows.
- Produces: `trashPhotos()`, `restoreTrashedPhotos()`, `requestPermanentDeletion()`, and `BulkPhotoMutationResult`. The distinct name/route prevents collision with upload-owned hidden restoration.

```ts
export function trashPhotos(tx: DbTransaction, input: { actor: AdminPrincipal; eventId: string; photoIds: readonly string[]; now: Date }): Promise<BulkPhotoMutationResult>;
export function restoreTrashedPhotos(tx: DbTransaction, input: { actor: AdminPrincipal; eventId: string; photoIds: readonly string[]; now: Date }): Promise<BulkPhotoMutationResult>;
export function requestPermanentDeletion(tx: DbTransaction, input: { actor: AdminPrincipal; photoId: string; confirmation: string; now: Date }): Promise<{ status: "scheduled"; photoId: string }>;
```

```ts
export interface TrashPhotosInput {
  actor: AdminPrincipal;
  eventId: string;
  photoIds: readonly string[];
  now: Date;
}

export interface BulkPhotoMutationResult {
  changed: readonly { photoId: string; from: PhotoStatus; to: PhotoStatus }[];
  rejected: readonly { photoId: string; code: string }[];
}

export type DeletionTarget =
  | { kind: "object-version"; bucketRef: string; key: string; versionId: string }
  | { kind: "delete-marker"; bucketRef: string; key: string; versionId: string }
  | { kind: "multipart"; bucketRef: string; key: string; ossMultipartUploadId: string };
```

- [ ] **Step 1: Write failing transition, realtime, and archived-read-only tests**

```ts
it.each([
  ["hidden", "hidden"],
  ["published", "published"],
] as const)("restores %s through trash back to %s", async (before, restored) => {
  const photo = await seedPhoto({ status: before });
  await trashPhotos(tx, { actor: admin, eventId, photoIds: [photo.id], now });
  expect(await getPhoto(photo.id)).toMatchObject({ status: "trashed", preTrashState: before, deleteAfter: plusDays(now, 30) });
  await restoreTrashedPhotos(tx, { actor: admin, eventId, photoIds: [photo.id], now: plusDays(now, 1) });
  expect(await getPhoto(photo.id)).toMatchObject({ status: restored, preTrashState: null, deleteAfter: null });
});

it("commits public tombstones and photo state atomically", async () => {
  eventChanges.failNextAppend();
  await expect(trashPhotos(tx, { actor: admin, eventId, photoIds: [published.id], now })).rejects.toThrow();
  expect((await getPhoto(published.id)).status).toBe("published");
});

it("rejects photo changes while the event is archived", async () => {
  await archiveEvent(eventId);
  await expect(trashPhotos(tx, { actor: admin, eventId, photoIds: [published.id], now })).rejects.toMatchObject({ code: "EVENT_ARCHIVED_READ_ONLY" });
});

it.each([
  [admin, "DELETE 17", "FORBIDDEN"],
  [owner, "DELETE 18", "DELETE_CONFIRMATION_MISMATCH"],
] as const)("rejects unauthorized or mismatched permanent deletion", async (actor, confirmation, code) => {
  await expect(requestPermanentDeletion(tx, { actor, photoId: "photo-17", confirmation, now }))
    .rejects.toMatchObject({ code });
  expect(await countTombstones("photo-17")).toBe(0);
  expect(await countAuditActions("photo.delete_permanently_requested")).toBe(0);
});

it("atomically audits an owner-confirmed permanent deletion request", async () => {
  const result = await requestPermanentDeletion(tx, { actor: owner, photoId: "photo-17", confirmation: "DELETE 17", now });
  expect(result).toEqual({ status: "scheduled", photoId: "photo-17" });
  expect(await lastAudit()).toMatchObject({ action: "photo.delete_permanently_requested", targetId: "photo-17" });
});

it("rolls back a permanent deletion request when audit persistence fails", async () => {
  audit.failNextAppend();
  await expect(requestPermanentDeletion(tx, { actor: owner, photoId: "photo-17", confirmation: "DELETE 17", now }))
    .rejects.toThrow();
  expect(await countTombstones("photo-17")).toBe(0);
});
```

- [ ] **Step 2: Apply the new migration in test and confirm transition tests fail**

Run: `pnpm db:migrate:test && pnpm vitest run tests/integration/trash-restore.test.ts`

Expected: FAIL because expiry/tombstone tables and trash-specific services do not exist.

- [ ] **Step 3: Implement row-locked bulk mutation and owner-only permanent delete requests**

Migration `0010_photo_deletion.sql` reuses upload-owned nullable `pre_trash_state`/`trashed_at` and heavy-media-owned `deletion_generation`; it only adds `delete_after`, `deletion_tombstones`, and child `deletion_targets`. Use one partial unique index on `(tombstone_id, kind, bucket_ref, object_key, object_version_id) WHERE object_version_id IS NOT NULL` and another on `(tombstone_id, kind, bucket_ref, object_key, multipart_upload_id) WHERE multipart_upload_id IS NOT NULL`, avoiding PostgreSQL's multiple-NULL uniqueness behavior. Update `REQUIRED_SCHEMA_VERSION` to `"0010_photo_deletion"` and migration inventory through `0010`.

Every mutation calls foundation `lockMutableEvent(tx, eventId)` before photos. Lock photo IDs in sorted order to prevent deadlocks. Trash only published/hidden photos, preserve original state, set 30-day expiry, append `photo.trashed`, and audit in one transaction. `restoreTrashedPhotos()` restores only before a cleanup generation starts, clears expiry, returns exactly to the saved `preTrashState` (`published` or `hidden`), and appends `photo.restored`; the public change projection must still return no photo payload when that restored state is hidden. Permanent deletion accepts only an already trashed photo, requires owner permission plus the exact normalized phrase `DELETE {displayNumber}`, writes the audit row and durable requested tombstone in the same transaction, and never deletes inline. An audit failure rolls the request back.

```ts
export async function trashPhotos(tx: DbTransaction, input: TrashPhotosInput): Promise<BulkPhotoMutationResult> {
  requirePermission(input.actor, "events:manage");
  await lockMutableEvent(tx, input.eventId);
  const photos = await photoRepository.lockByIds(tx, input.eventId, [...input.photoIds].sort());
  const changed = [] as BulkPhotoMutationResult["changed"];
  const rejected = [] as BulkPhotoMutationResult["rejected"];
  for (const photo of photos) {
    if (photo.status !== "published" && photo.status !== "hidden") {
      rejected.push({ photoId: photo.id, code: "PHOTO_NOT_TRASHABLE" });
      continue;
    }
    await photoRepository.setTrashed(tx, photo.id, photo.status, input.now, addDays(input.now, 30));
    await appendEventChange(tx, { eventId: input.eventId, type: "photo.trashed", photoId: photo.id });
    changed.push({ photoId: photo.id, from: photo.status, to: "trashed" });
  }
  await audit.append(tx, {
    actorKind: "administrator",
    actorAdministratorId: input.actor.administratorId,
    action: "photos.trash",
    targetType: "event",
    targetId: input.eventId,
    eventId: input.eventId,
    beforeSummary: null,
    afterSummary: { changed, rejected },
  });
  return { changed, rejected };
}
```

- [ ] **Step 4: Run integration plus public deep-link and SSE E2E tests**

Run: `pnpm vitest run tests/integration/trash-restore.test.ts tests/integration/public-changes-api.test.ts tests/integration/public-sse.test.ts && pnpm playwright test apps/web/tests/e2e/photo-trash.spec.ts`

Expected: PASS; trashed deep links immediately return 404, connected clients remove the photo within five seconds, and hidden restoration never publishes it.

- [ ] **Step 5: Commit recoverable photo deletion state**

```bash
git add packages/db/migrations/0010_photo_deletion.sql packages/db/src/schema/photos.ts packages/db/src/schema/deletion.ts packages/db/src/repositories/deletion.pg.ts packages/db/src/index.ts packages/db/tests/integration/migrations.test.ts packages/contracts/src/deletion.ts packages/contracts/src/index.ts apps/web/src/server/composition.ts apps/web/src/server/photos/photo-trash-service.ts apps/web/src/app/api/admin/events/\[eventId\]/photos/trash/route.ts apps/web/src/app/api/admin/events/\[eventId\]/photos/restore-trash/route.ts apps/web/src/app/api/admin/photos/\[photoId\]/delete/route.ts tests/integration/trash-restore.test.ts apps/web/tests/e2e/photo-trash.spec.ts
git commit -m "feat: add photo trash and exact restore state"
```

### Task 7: Delete Every Version Through Durable Tombstones

**Files:**
- Create: `packages/oss/src/object-versions.ts`
- Create: `packages/oss/src/cleanup-session.ts`
- Modify: `packages/oss/src/index.ts`
- Create: `apps/worker/src/cleanup/deletion-planner.ts`
- Create: `apps/worker/src/cleanup/deletion-worker.ts`
- Create: `apps/worker/src/cleanup/trash-expiry-scheduler.ts`
- Create: `apps/worker/src/cleanup/orphan-reconciler.ts`
- Create: `apps/worker/src/cleanup/event-asset-cleaner.ts`
- Modify: `apps/worker/src/media/lease-repository.ts`
- Modify: `apps/worker/src/media/variant-publisher.ts`
- Modify: `packages/db/src/schema/media.ts`
- Modify: `packages/db/src/schema/deletion.ts`
- Modify: `packages/db/src/schema/event-assets.ts`
- Create: `packages/db/migrations/0011_deletion_fencing.sql`
- Modify: `apps/web/src/server/composition.ts`
- Modify: `packages/db/tests/integration/migrations.test.ts`
- Modify: `packages/db/src/repositories/deletion.pg.ts`
- Modify: `packages/db/src/repositories/event-asset-repository.ts`
- Test: `tests/unit/deletion-planner.test.ts`
- Test: `tests/integration/deletion-worker.test.ts`
- Test: `tests/integration/trash-expiry-scheduler.test.ts`
- Test: `tests/integration/event-asset-cleanup.test.ts`
- Test: `tests/security/cleanup-session-policy.test.ts`

**Interfaces:**
- Consumes: `DeletionTombstone`, the ticket-owned `sourceKey/sourcePrefix`, frozen quarantine object, variants, attempt object ledger, recorded multipart upload IDs, superseded `event_assets.retain_until`, and exact `orphan_object_records` produced by failed asset/style copies.
- Produces: `listExactObjectVersions()`, `fencePhotoForDeletion()`, `scheduleExpiredPhotoDeletions()`, staged `advanceDeletionPlan()`, `processDeletionTombstone()`, `cleanExpiredEventAssets()`, and `reconcileRecordedOrphans()`.

```ts
export interface ExactVersionEntry { kind: "object-version" | "delete-marker"; bucketRef: string; key: string; versionId: string }
export function listExactObjectVersions(port: ObjectVersionPort, sourcePrefix: string, sourceKey: string): Promise<readonly ExactVersionEntry[]>;
export function issueCleanupSession(input: { sourceBucket: string; sourcePrefix: string; targets: readonly DeletionTarget[]; durationSeconds: 900 }): Promise<TemporaryCleanupCredentials>;
export type DeletionPlanningStage = "fence_requested" | "waiting_for_media" | "discovering_targets" | "ready";
export function fencePhotoForDeletion(tx: DbTransaction, photoId: string, expectedGeneration: bigint): Promise<"fenced" | "stale">;
export function scheduleExpiredPhotoDeletions(input: { now: Date; batchSize: number }): Promise<{ planned: number; skippedActive: number }>;
export function advanceDeletionPlan(input: { tombstoneId: string; now: Date }): Promise<{ stage: DeletionPlanningStage; runAfter: Date | null } | { status: "stale" }>;
export function processDeletionTombstone(tombstoneId: string): Promise<"complete" | "retry-scheduled" | "stale">;
export function cleanExpiredEventAssets(input: { now: Date; batchSize: number }): Promise<{ cleaned: number; retryScheduled: number }>;
export function reconcileRecordedOrphans(input: { mode: "report" | "repair"; before: Date }): Promise<ReconciliationReport>;
```

- [ ] **Step 1: Write failing exact-prefix, retry, and race tests**

```ts
it("rejects any version-list result outside the ticket source key", async () => {
  oss.listObjectVersionsResult = [
    { key: ticket.sourceKey, versionId: "v1" },
    { key: `${ticket.sourcePrefix}intruder.cr3`, versionId: "v2" },
  ];
  await expect(listExactObjectVersions(oss, ticket.sourcePrefix, ticket.sourceKey)).rejects.toMatchObject({ code: "OSS_PREFIX_ESCAPE" });
});

it("freezes every exact target before deleting and retries only failures", async () => {
  const tombstone = await planDeletionWithTwoSourceVersionsAndThreeVariants();
  oss.failOnce(tombstone.targets[2]);
  expect(await processDeletionTombstone(tombstone.id)).toBe("retry-scheduled");
  expect(await processDeletionTombstone(tombstone.id)).toBe("complete");
  expect(oss.deleteCount(tombstone.targets[0])).toBe(1);
  expect((await getPhoto(tombstone.photoId)).status).toBe("deleted");
});

it("does not create deletion targets when restore wins the generation race", async () => {
  const pause = deletionHarness.pauseBeforeDeletionFence();
  const planning = advanceDeletionPlan({ tombstoneId: tombstone.id, now });
  await pause.waitUntilPaused();
  await restoreTrashedPhotos(tx, restoreInput(photo.id));
  pause.resume();
  expect(await planning).toEqual({ status: "stale" });
  expect(await countTombstones(photo.id)).toBe(0);
});

it("deletes a trashed photo even when its event is archived after the request", async () => {
  const requested = await requestPermanentDeletion(tx, permanentDeleteInput(photo.id));
  await archiveEventForTest(photo.eventId);
  expect(await processDeletionTombstone(await tombstoneIdFor(requested.photoId))).toBe("complete");
  expect((await getPhoto(photo.id)).status).toBe("deleted");
});

it("schedules only photos whose 30-day retention elapsed", async () => {
  await seedTrashedPhoto({ id: "due", deleteAfter: addSeconds(now, -1) });
  await seedTrashedPhoto({ id: "future", deleteAfter: addDays(now, 1) });
  expect(await scheduleExpiredPhotoDeletions({ now, batchSize: 100 })).toEqual({ planned: 1, skippedActive: 0 });
  expect(await countTombstones("due")).toBe(1);
  expect(await countTombstones("future")).toBe(0);
});

it("fences a running media attempt before freezing deletion targets", async () => {
  const worker = pauseWorkerBeforeVariantWrite(photo.id);
  const planning = advanceDeletionPlan({ tombstoneId: tombstone.id, now });
  await worker.observeCancellation();
  expect(await db.withTransaction((tx) => reserveMediaAttemptObject(tx, worker.reservationInput()))).toEqual({ status: "fenced" });
  await worker.finishAsDeadAfterFence();
  expect(await planning).toMatchObject({ stage: "waiting_for_media", runAfter: expect.any(Date) });
  expect(await advanceDeletionPlan({ tombstoneId: tombstone.id, now: plusSeconds(now, 5) })).toMatchObject({ stage: "discovering_targets" });
  expect(await listActiveMediaJobs(photo.id)).toEqual([]);
});

it("persists a wait stage instead of holding a transaction or worker slot", async () => {
  await seedRunningMediaLease(photo.id, { expiresAt: plusSeconds(now, 30) });
  const result = await advanceDeletionPlan({ tombstoneId: tombstone.id, now });
  expect(result).toEqual({ stage: "waiting_for_media", runAfter: plusSeconds(now, 5) });
  expect(db.openTransactions()).toBe(0);
  expect(await loadTombstone(tombstone.id)).toMatchObject({ planningStage: "waiting_for_media", nextPlanningAt: plusSeconds(now, 5) });
});

it("narrows cleanup role and session policies to one prefix and frozen targets", async () => {
  expect(longLivedCleanerPolicy()).toEqual(assumeOnly(cleanupRoleArn));
  const credentials = await issueCleanupSession(cleanupInput(tombstone));
  await expect(cleanupOss(credentials).listObjectVersions(otherTicket.sourcePrefix)).rejects.toMatchObject({ code: "AccessDenied" });
  await expect(cleanupOss(credentials).deleteVersion(unrecordedTarget)).rejects.toMatchObject({ code: "AccessDenied" });
  await expect(cleanupOss(credentials).abortMultipart(unrecordedUpload)).rejects.toMatchObject({ code: "AccessDenied" });
  await expect(cleanupOss(credentials).listObjects(ticket.sourcePrefix)).rejects.toMatchObject({ code: "AccessDenied" });
});

it("uses DeleteObjectVersion and rejects a version absent from the persisted target allowlist", async () => {
  const credentials = await issueCleanupSession(cleanupInput(tombstone));
  await expect(deleteRecordedVersion(credentials, tombstone, recordedTarget)).resolves.toBeUndefined();
  await expect(deleteRecordedVersion(credentials, tombstone, { ...recordedTarget, versionId: "unrecorded" }))
    .rejects.toMatchObject({ code: "CLEANUP_TARGET_NOT_RECORDED" });
  expect(oss.deleteVersion).toHaveBeenCalledTimes(1);
  expect(credentials.policy.actionsFor(recordedTarget)).toEqual(["oss:DeleteObjectVersion"]);
  expect(credentials.policy.allows("oss:DeleteObject", recordedTarget)).toBe(false);
});

it("cleans due superseded assets and exact failed-copy orphans without touching active bindings", async () => {
  await seedEventAsset({ id: "bound", retainUntil: null, bound: true });
  await seedEventAsset({ id: "due", retainUntil: addSeconds(now, -1), bound: false });
  await seedOrphanObject({ id: "orphan", createdAt: addDays(now, -1), cleanedAt: null });
  expect(await cleanExpiredEventAssets({ now, batchSize: 100 })).toEqual({ cleaned: 2, retryScheduled: 0 });
  expect(await loadEventAsset("bound")).toMatchObject({ deletedAt: null });
  expect(await loadEventAsset("due")).toMatchObject({ deletedAt: expect.any(Date) });
  expect(await loadOrphanObject("orphan")).toMatchObject({ cleanedAt: expect.any(Date) });
});
```

- [ ] **Step 2: Run deletion tests and verify the current cleanup assumptions fail**

Run:

```bash
pnpm vitest run --project unit tests/unit/deletion-planner.test.ts
pnpm test:integration -- tests/integration/deletion-worker.test.ts tests/integration/trash-expiry-scheduler.test.ts tests/integration/event-asset-cleanup.test.ts
pnpm test:security -- tests/security/cleanup-session-policy.test.ts
```

Expected: FAIL because version enumeration, frozen targets, and per-target outcomes are missing.

- [ ] **Step 3: Implement guarded version discovery and idempotent target deletion**

```ts
export async function listExactObjectVersions(
  port: ObjectVersionPort,
  sourcePrefix: string,
  sourceKey: string,
): Promise<readonly ExactVersionEntry[]> {
  assertTicketOwnedPrefix(sourcePrefix, sourceKey);
  const found: ExactVersionEntry[] = [];
  for await (const page of port.listObjectVersions({ prefix: sourcePrefix, maxKeys: 100 })) {
    for (const item of page.versions) {
      if (item.key !== sourceKey) throw new CleanupSafetyError("OSS_PREFIX_ESCAPE");
      found.push({ kind: "object-version", bucketRef: port.bucketRef, key: item.key, versionId: item.versionId });
    }
    for (const item of page.deleteMarkers) {
      if (item.key !== sourceKey) throw new CleanupSafetyError("OSS_PREFIX_ESCAPE");
      found.push({ kind: "delete-marker", bucketRef: port.bucketRef, key: item.key, versionId: item.versionId });
    }
  }
  return found;
}
```

Migration `0011_deletion_fencing.sql` adds `planning_stage NOT NULL DEFAULT 'fence_requested'`, `next_planning_at`, and planning lease fields to tombstones, so requests already written by `0010` enter the first durable stage; the attempt ledger already has its non-null photo-deletion-generation snapshot from `0008`. It also adds `cleanup_attempts`, `next_cleanup_at`, `cleanup_lease_owner`, `cleanup_lease_until`, and a redacted `cleanup_error_code` to both `event_assets` and `orphan_object_records`, with a partial due-work index; initialize superseded assets from `retain_until` and existing orphan rows from `created_at`. It leaves the upload-owned media-job fields and status set unchanged. Update the event-asset schema mapping, set `REQUIRED_SCHEMA_VERSION` to `"0011_deletion_fencing"`, and update migration inventory through `0011`.

Grant the long-lived cleaner identity only `sts:AssumeRole` for the cleanup role. For each planning/deletion attempt, issue a 900-second session policy whose `oss:ListObjectVersions` statement targets the incoming Bucket and has `StringEquals: {"oss:Prefix": sourcePrefix}`; `oss:DeleteObjectVersion` statements enumerate only exact recorded object-Key resources and `oss:AbortMultipartUpload` statements enumerate only exact recorded multipart-Key resources. Because RAM object resources do not encode a version ID, `deleteRecordedVersion()` must load the immutable target row and reject any caller-supplied key/versionId pair absent from that tombstone or asset-cleanup lease before making the SDK call. Do not grant `oss:DeleteObject` as a fallback. The service passes exactly one stored prefix and rejects every nonexact Key.

Deletion planning is a durable state machine, never one long transaction or blocking worker call:

1. `fence_requested`: in one short transaction lock event→photo, verify still trashed/generation, increment deletion generation, change queued/retry_wait media jobs to existing terminal state `dead`, fence running jobs by incrementing their lease generation, and persist `waiting_for_media` with `next_planning_at = now + 5s`.
2. `waiting_for_media`: in a new short transaction mark every generation-fenced/expired `running` job `dead`, then check that no live lease or `reserved` attempt row remains. Exact-Key orphan reconciliation Heads any old `reserved` row and changes it to `stored|cleanup_pending|deleted`; if work remains, persist a capped retry time and return immediately. Never sleep, hold a transaction, or hold a worker slot. When clear, CAS to `discovering_targets`.
3. `discovering_targets`: outside a transaction issue the narrow cleanup session and enumerate the one source prefix. Then in a new transaction lock the event row only to preserve global lock order, but do not call `lockMutableEvent()` or reject `archived`: executing a permanent-delete request/tombstone that was already authorized and committed is required maintenance, not a new administrator content mutation. Re-lock photo/tombstone, CAS the generation/stage, read all quarantine/variant/attempt/multipart ledgers, insert immutable targets, and set `ready`. If the worker crashes, its planning lease expires and another worker resumes the same stage.

The expiry scheduler selects due trashed photos with `FOR UPDATE SKIP LOCKED` in bounded batches and creates only `fence_requested` tombstones. Worker claims one ready tombstone with a lease, treats OSS 404 as success, records each result independently, retries failures with capped exponential backoff, and sets photo `deleted` only when every target is successful and generation still matches. `event-asset-cleaner.ts` separately claims unbound superseded assets whose `retain_until <= now` and exact `orphan_object_records` whose `cleaned_at IS NULL`, rechecks that no active binding references the asset, deletes the persisted `object_key + object_version_id` with an exact-target cleanup session, and only then writes `event_assets.deleted_at` or `orphan_object_records.cleaned_at`; failures retain the row and retry with capped backoff. Neither cleanup path calls `ListObjects`, lists event prefixes, derives target paths from user input, or performs OSS calls while a database transaction is open.

- [ ] **Step 4: Run cleanup tests with multiple versions, 404s, retries, and a restore race**

Run:

```bash
pnpm db:migrate:test
pnpm vitest run --project unit tests/unit/deletion-planner.test.ts
pnpm test:integration -- tests/integration/deletion-worker.test.ts tests/integration/trash-expiry-scheduler.test.ts tests/integration/event-asset-cleanup.test.ts tests/integration/trash-restore.test.ts
pnpm test:security -- tests/security/cleanup-session-policy.test.ts
```

Expected: PASS; all source versions and delete markers are recorded, no completed target repeats, OSS 404 is confirmed absence, a photo remains nondeleted while any target has an unconfirmed/transient failure, due superseded event assets and failed-copy orphans are cleaned by exact version, and an actively bound asset is never selected.

- [ ] **Step 5: Commit durable exact-target cleanup**

```bash
git add packages/oss/src/object-versions.ts packages/oss/src/cleanup-session.ts packages/oss/src/index.ts packages/db/src/repositories/deletion.pg.ts packages/db/src/repositories/event-asset-repository.ts packages/db/src/schema/media.ts packages/db/src/schema/deletion.ts packages/db/src/schema/event-assets.ts packages/db/migrations/0011_deletion_fencing.sql apps/web/src/server/composition.ts packages/db/tests/integration/migrations.test.ts apps/worker/src/cleanup/deletion-planner.ts apps/worker/src/cleanup/deletion-worker.ts apps/worker/src/cleanup/trash-expiry-scheduler.ts apps/worker/src/cleanup/orphan-reconciler.ts apps/worker/src/cleanup/event-asset-cleaner.ts apps/worker/src/media/lease-repository.ts apps/worker/src/media/variant-publisher.ts tests/unit/deletion-planner.test.ts tests/integration/deletion-worker.test.ts tests/integration/trash-expiry-scheduler.test.ts tests/integration/event-asset-cleanup.test.ts tests/security/cleanup-session-policy.test.ts
git commit -m "feat: delete versioned photo objects with tombstones"
```

### Task 8: Extend Existing Administrator Media Controls for Heavy Formats

**Files:**
- Modify: `packages/contracts/src/media.ts`
- Create: `apps/decoder-sandbox/src/capabilities.ts`
- Modify: `apps/web/src/server/photos/photo-admin-service.ts`
- Modify: `apps/web/src/app/api/admin/media-capabilities/route.ts`
- Modify: `apps/web/src/app/(admin)/admin/events/[eventId]/page.tsx`
- Create: `apps/web/src/features/admin-photos/HeavyMediaCapabilitiesCard.tsx`
- Modify: `tests/integration/photo-admin.test.ts`
- Test: `apps/web/tests/e2e/admin-heavy-media.spec.ts`

**Interfaces:**
- Consumes: upload Task 9's `retryPhotoProcessing(input): Promise<{ jobId: string; status: "queued" }>`, `getMediaCapabilities()`, existing administrator photo test suite, foundation `AdminPrincipal`, current event-row lock/read-only guard, and media fencing from Tasks 1–3.
- Produces: widened heavy-format capability projection and retry classification using the same upload-owned service/routes. Standard failure filtering, bulk hide/restore, quarantine confirmation, original signing, and audit behavior remain owned and tested by upload Task 9; this task does not reimplement them.

```ts
export interface HeavyMediaCapabilities {
  decoderImageDigest: string;
  formats: readonly ["jpeg", "png", "webp", "heic", "heif", "tiff", "cr2", "cr3", "nef", "nrw", "arw", "dng", "raf", "orf", "rw2"];
  derivativeSpecVersion: 1;
  libvips: "8.17.2"; libheif: "1.22.0"; libRaw: "0.21.4"; exifTool: "13.36";
}
export function getMediaCapabilities(): HeavyMediaCapabilities;
```

- [ ] **Step 1: Write failing heavy-format retry and capability tests**

```ts
it("extends the existing capability endpoint with the locked heavy decoder", async () => {
  expect(getMediaCapabilities()).toEqual(expect.objectContaining({
    decoderImageDigest: process.env.DECODER_IMAGE_DIGEST,
    formats: ["jpeg", "png", "webp", "heic", "heif", "tiff", "cr2", "cr3", "nef", "nrw", "arw", "dng", "raf", "orf", "rw2"],
    libheif: "1.22.0", libRaw: "0.21.4",
  }));
});

it("renders immutable image digest and every actual heavy format in the existing admin page", async ({ page }) => {
  await page.goto(`/admin/events/${eventId}`);
  const card = page.getByTestId("heavy-media-capabilities");
  await expect(card).toContainText("sha256:");
  for (const label of ["HEIC", "TIFF", "CR2", "CR3", "NEF", "NRW", "ARW", "DNG", "RAF", "ORF", "RW2"]) {
    await expect(card).toContainText(label);
  }
});

it.each([
  ["heic", "regular"], ["tiff", "regular"], ["cr3", "raw"], ["nef", "raw"], ["arw", "raw"],
] as const)("routes %s retries through the existing fenced %s queue", async (suffix, queue) => {
  const photo = await seedFailedHeavyPhoto({ normalizedBasename: `sample.${suffix}`, queue });
  await expect(retryPhotoProcessing({ actor: admin, photoId: photo.id, confirmedQuarantine: false, now }))
    .resolves.toMatchObject({ status: "queued", jobId: expect.any(String) });
  expect(await loadJobForPhoto(photo.id)).toMatchObject({ status: "queued", queue });
});

```

- [ ] **Step 2: Run the admin tests and verify missing routes/services**

Run: `pnpm vitest run tests/integration/photo-admin.test.ts && pnpm playwright test apps/web/tests/e2e/admin-heavy-media.spec.ts`

Expected: FAIL because the existing capability union and retry classifier include only JPEG/PNG/WebP.

- [ ] **Step 3: Extend the existing capability and retry paths without duplicating standard controls**

Extend the upload-owned `getMediaCapabilities()` constant and endpoint in place. `decoder:inspect` compares OCI labels and installed binaries with that same constant and fails readiness on mismatch; the digest always comes from immutable `DECODER_IMAGE_DIGEST`. Add only a heavy-capability card to the existing event admin page; it consumes the existing capability endpoint and shows the digest plus actual supported list, without implementing another failure list or action service. Extend the upload-owned retry path to preserve the stored media job queue and validate it against `classifyDeclaredExtension(photo.normalizedBasename)`—HEIC/HEIF/TIFF stay `regular`, RAW families stay `raw`, and the sandbox's magic/probe remains authoritative—while preserving its exact `AdminPrincipal`, `confirmedQuarantine`, `{ status: "queued" }`, event-first lock, archive rejection, unique active job, and audit semantics. Do not add a second list, hide/restore, retry, or original-download service.

- [ ] **Step 4: Run API, E2E, authorization, and log-leak tests**

Run: `pnpm vitest run tests/integration/photo-admin.test.ts && pnpm playwright test apps/web/tests/e2e/admin-heavy-media.spec.ts && pnpm typecheck`

Expected: PASS; heavy failures use the existing safe projection, retries select the correct isolated queue, and all upload Task 9 hide/restore/quarantine/original-download tests remain green.

- [ ] **Step 5: Commit administrator media controls**

```bash
git add packages/contracts/src/media.ts apps/decoder-sandbox/src/capabilities.ts apps/web/src/server/photos/photo-admin-service.ts apps/web/src/app/api/admin/media-capabilities/route.ts apps/web/src/app/\(admin\)/admin/events/\[eventId\]/page.tsx apps/web/src/features/admin-photos/HeavyMediaCapabilitiesCard.tsx tests/integration/photo-admin.test.ts apps/web/tests/e2e/admin-heavy-media.spec.ts
git commit -m "feat: extend media controls for heavy formats"
```

### Task 9: Add Health, Reconciliation, Deployment, and Alerts

**Files:**
- Create: `packages/observability/package.json`
- Create: `packages/observability/tsconfig.json`
- Create: `packages/observability/src/index.ts`
- Create: `packages/observability/src/redact.ts`
- Modify: `pnpm-lock.yaml`
- Modify: `package.json`
- Create: `apps/worker/src/health.ts`
- Modify: `apps/worker/package.json`
- Modify: `apps/worker/src/index.ts`
- Create: `scripts/ops/check-config.ts`
- Create: `scripts/ops/reconcile.ts`
- Create: `scripts/security/scan-decoder-image.ts`
- Create: `security/decoder-vulnerability-policy.json`
- Create: `infra/compose/compose.production.yml`
- Modify: `infra/nginx/photo-live.conf`
- Create: `infra/alerts/photo-live.rules.yml`
- Modify: `apps/web/src/app/api/health/ready/route.ts`
- Modify: `.env.example`
- Test: `tests/integration/operations.test.ts`
- Test: `tests/security/log-redaction.test.ts`
- Test: `tests/security/decoder-image-scan.test.ts`

**Interfaces:**
- Consumes: database queue state, worker leases, abort records, tombstones, attempt ledgers, web liveness/readiness, and SSE endpoint.
- Produces: `redactLogValue()`, `getWorkerHealth()`, `checkProductionConfig()`, `reconcile --mode=report|repair`, `scan-decoder-image`, production service constraints, and alert rules.

Wire all background loops delivered by this plan into the existing `@team-photo/worker` process in this task: regular/RAW media orchestration, upload reconciliation, stale multipart aborts, trash-expiry scheduling, staged deletion planning/execution, recorded orphan reconciliation, and expired event-asset/orphan cleanup. `apps/worker/src/index.ts` starts each bounded loop with independent cancellation/backoff and exposes their last-success/lag in `getWorkerHealth()`; production readiness fails when a required loop is absent or stale. Add `@team-photo/observability` to the worker manifest and lockfile rather than relying on an undeclared workspace import.

- [ ] **Step 1: Write failing readiness, redaction, reconciliation, and config tests**

```ts
it.each([
  "AccessKeySecret=abc", "SecurityToken=abc", "#code=bootstrap", "Signature=abc&Expires=1",
])("redacts %s", (secret) => {
  expect(JSON.stringify(redactLogValue({ url: `https://example.test/path?${secret}` }))).not.toContain(secret.split("=")[1]);
});

it("keeps liveness true but readiness false when PostgreSQL is unavailable", async () => {
  db.setUnavailable();
  expect((await get("/api/health/live")).status).toBe(200);
  const ready = await get("/api/health/ready");
  expect(ready.status).toBe(503);
  expect(await ready.json()).toEqual({ status: "not_ready", checks: { database: "unavailable", queue: "unknown" } });
});

it("production compose enforces decoder isolation", async () => {
  const decoder = parseCompose().services["decoder-sandbox"];
  expect(decoder.profiles).toEqual(["task-image-only"]);
  expect(decoder.network_mode).toBe("none");
  expect(decoder.read_only).toBe(true);
  expect(decoder.user).toBe("65532:65532");
  expect(decoder.security_opt).toContain("no-new-privileges:true");
});

it("rejects decoder slots above half the detected CPU count without the release override", () => {
  expect(() => validateMediaConcurrency({ detectedCpuCount: 8, regularSlots: 4, rawSlots: 1, allowOversubscription: false }))
    .toThrowError("MEDIA_CPU_OVERSUBSCRIBED");
  expect(() => validateMediaConcurrency({ detectedCpuCount: 8, regularSlots: 3, rawSlots: 1, allowOversubscription: false }))
    .not.toThrow();
});

it("fails the release gate when the pinned decoder scan violates policy", async () => {
  scanFixture.criticalCount = 1;
  await expect(scanDecoderImage({ digest: "sha256:locked", policy: "release" }))
    .rejects.toMatchObject({ code: "DECODER_VULNERABILITY_GATE_FAILED" });
  expect(scanFixture.lastReference).toBe("sha256:locked");
});
```

- [ ] **Step 2: Run operations tests and confirm missing production configuration**

Run:

```bash
pnpm test:integration -- tests/integration/operations.test.ts
pnpm test:security -- tests/security/log-redaction.test.ts tests/security/decoder-image-scan.test.ts
```

Expected: FAIL because worker health, structured redaction, build-only decoder compose profile, vulnerability gate, and reconciliation commands do not exist.

- [ ] **Step 3: Implement production checks without exposing secrets**

`/health/live` checks only the running process. `/health/ready` checks a one-second PostgreSQL query and the ability to observe runnable queue rows; return fixed public codes only. Worker startup validates `2 × (regularSlots + rawSlots) <= detectedCpuCount` unless the explicit release setting `MEDIA_ALLOW_CPU_OVERSUBSCRIPTION=true` is present; default to 3+1 on the 8-vCPU host. Worker heartbeats include worker ID, image digest, supported format list, queue, last lease time, and timestamp but no source Key. Reconciliation reports and optionally repairs only database-recorded expired tickets, multipart upload IDs, attempt Keys, expired unbound event assets, exact failed-copy orphan records, stale leases, and tombstones; it never deletes the retained original of a failed/unsupported/quarantined photo and performs no Bucket-wide list.

Nginx must set `proxy_buffering off`, `proxy_read_timeout 75s`, and pass SSE heartbeats every 25 seconds; access logs omit query strings on signed asset and upload routes. Compose runs web, worker, PostgreSQL, and Nginx separately. `decoder-sandbox` exists only under the non-default `task-image-only` profile as a reproducible image/config template; it is never a persistent service. Worker launches one container per job with no network, read-only root, non-root user, seccomp, resource limits, and no shared environment file. Alerts cover dead worker, queue age, regular/RAW publish latency, dead letters, tombstone retry age, unreconciled multipart count, OSS errors, database readiness, storage bytes, requests, egress, and cost budgets.

`scan-decoder-image` requires the immutable digest, emits a CycloneDX SBOM plus JSON vulnerability report under `artifacts/security/`, and exits nonzero when `security/decoder-vulnerability-policy.json` is violated; release CI must run it without a skip fallback. The runbook schedules a monthly dependency review and an immediate rebuild/retest for applicable published decoder CVEs. A decoder dependency bump must rerun the complete format corpus, isolation, adversarial, and image-scan gates before rollout.

Create `@team-photo/observability` with `type: "module"`, `exports: { ".": "./src/index.ts" }`, the same `typecheck`/`lint` scripts as existing workspace packages, and exact runtime `pino@10.3.1`; add its `@team-photo/observability@workspace:*` consumer dependency to `@team-photo/worker` and regenerate `pnpm-lock.yaml`. Export `redactLogValue` from `src/index.ts`. `scripts/ops/check-config.ts` implements `checkProductionConfig()` and exits nonzero unless `docker compose config`, an ephemeral pinned Nginx `nginx -t`, decoder profile isolation, required SSE directives, and CPU-slot validation all pass. Add root scripts `ops:config:check`, `ops:reconcile`, and `security:scan-decoder-image` pointing to their exact TypeScript entry points before this task's verification step. The vulnerability policy is exact and versioned:

```json
{
  "schemaVersion": 1,
  "maximumDatabaseAgeHours": 24,
  "failOn": [
    { "severity": "CRITICAL", "fixAvailable": "any" },
    { "severity": "HIGH", "fixAvailable": true }
  ],
  "ignoredVulnerabilities": []
}
```

```nginx
location ~ ^/api/public/events/[^/]+/stream$ {
    proxy_pass http://web:3000;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 75s;
    access_log /var/log/nginx/photo-sse.log photo_without_args;
}
```

```yaml
decoder-sandbox:
  image: ${DECODER_IMAGE_DIGEST}
  profiles: ["task-image-only"]
  network_mode: none
  read_only: true
  user: "65532:65532"
  security_opt:
    - no-new-privileges:true
    - seccomp:/etc/photo-live/decoder-seccomp.json
  pids_limit: 64
  cap_drop: [ALL]
```

- [ ] **Step 4: Validate compose, Nginx, logs, health, and report-only reconciliation**

Run:

```bash
pnpm ops:config:check
pnpm security:scan-decoder-image
pnpm test:integration -- tests/integration/operations.test.ts
pnpm test:security -- tests/security/log-redaction.test.ts tests/security/decoder-image-scan.test.ts
pnpm ops:reconcile --mode=report
```

Expected: PASS; report mode makes no writes, signed queries and credentials never appear in captured logs, and invalid decoder isolation prevents production startup.

- [ ] **Step 5: Commit production operations**

```bash
git add packages/observability/package.json packages/observability/tsconfig.json packages/observability/src/index.ts packages/observability/src/redact.ts pnpm-lock.yaml package.json apps/worker/package.json apps/worker/src/index.ts apps/worker/src/health.ts scripts/ops/check-config.ts scripts/ops/reconcile.ts scripts/security/scan-decoder-image.ts security/decoder-vulnerability-policy.json infra/compose/compose.production.yml infra/nginx/photo-live.conf infra/alerts/photo-live.rules.yml apps/web/src/app/api/health/ready/route.ts .env.example tests/integration/operations.test.ts tests/security/log-redaction.test.ts tests/security/decoder-image-scan.test.ts
git commit -m "feat: harden media operations and deployment"
```

### Task 10: Prove Large-Event Acceptance and Performance Gates

**Files:**
- Test: `apps/web/tests/e2e/large-upload.spec.ts`
- Test: `apps/web/tests/e2e/photo-trash.spec.ts`
- Create: `tests/perf/mixed-media.ts`
- Create: `tests/perf/concurrent-upload.ts`
- Create: `tests/security/decoder-adversarial.test.ts`
- Create: `scripts/acceptance/heavy-media.ts`
- Modify: `package.json`
- Modify: `pnpm-lock.yaml`
- Create: `docs/operations/heavy-media-runbook.md`

**Interfaces:**
- Consumes: all tasks in this plan plus public realtime removal from the public-gallery plan.
- Produces: `pnpm acceptance:heavy-media`, a machine-readable `artifacts/acceptance/heavy-media.json`, and an operator runbook with pass/fail thresholds.

- [ ] **Step 1: Write the acceptance runner with explicit hard gates**

```ts
const gates = {
  concurrentUploaders: 20,
  concurrentSseClients: 300,
  defaultFileLimitBytes: 500_000_000,
  maximumConfigurableBytes: 5_000_000_000,
  regularP95Ms: 20_000,
  rawP95Ms: 120_000,
  tombstoneVisibilityMs: 5_000,
  regularMaxBytesForLatencyGate: 50_000_000,
  rawMaxBytesForLatencyGate: 100_000_000,
} as const;

assertAtLeast(results.concurrentUploaders, gates.concurrentUploaders);
assertAtLeast(results.concurrentSseClients, gates.concurrentSseClients);
assertAtMost(results.regularPublishP95Ms, gates.regularP95Ms);
assertAtMost(results.rawPublishP95Ms, gates.rawP95Ms);
assertAtMost(results.publicRemovalMaxMs, gates.tombstoneVisibilityMs);
assertEqual(results.publicRemovalViolations, 0);
assertTrue(results.rawSaturationDidNotBreachRegularP95);
assertTrue(results.allDeclaredKnownGoodSamplesPublished);
assertTrue(results.decoderIsolationPassed);
assertTrue(results.decoderVulnerabilityGatePassed);
assertTrue(results.cleanupMinimumPrivilegePassed);
assertTrue(results.allDeletionTargetsConfirmed);
```

- [ ] **Step 2: Run the acceptance command and capture each unmet gate**

Run: `pnpm acceptance:heavy-media -- --environment=staging --corpus=/srv/photo-live-acceptance/corpus.lock.json`

Expected: FAIL until staging has the private Buckets, exact RAM roles, decoder runtime, 20 concurrent uploader clients, licensed corpus, and observability endpoints configured.

- [ ] **Step 3: Complete cross-browser, load, safety, and recovery scenarios**

Add root script `acceptance:heavy-media` pointing to `scripts/acceptance/heavy-media.ts`; require `--environment=staging` and `--corpus` and reject local/mock endpoints for OSS, sandbox, STS, concurrency, or latency gates.

The runner must execute: iOS-WebKit and Android-Chromium narrow-screen reload during a 500 MB multipart upload; fingerprint mismatch rejection; STS refresh before three minutes; normal QR rotation with existing-ticket completion; emergency cancellation and recorded multipart abort; all regular/RAW samples; RAW saturation while regular images stay under p95; decoder timeout/OOM/pixel-bomb isolation; administrator heavy-format retry plus regression of upload-owned failure filters, quarantine confirmation and audited two-minute original download; hidden and published trash/restore paths; 30-day clock advance; multiple incoming versions; real cleanup STS acceptance proving only one prefix/exact frozen targets; per-target transient deletion failure; 300 simultaneous SSE clients with removal delivered to every one within five seconds; pinned-image vulnerability scan; and readiness/log-redaction checks. Record hardware, browser projects, decoder digest, schema version, OSS Region, sample hashes, counts, p50/p95/p99/max, removal-violation count, and failures in JSON.

```ts
const scenarios: readonly AcceptanceScenario[] = [
  interruptedMultipart500MB,
  fingerprintMismatch,
  stsRefreshAtThreeMinutes,
  drainingRotation,
  emergencyMultipartAbort,
  declaredFormatMatrix,
  rawSaturationIsolation,
  decoderAdversarialLimits,
  adminMediaFailureControl,
  hiddenAndPublishedRestore,
  thirtyDayDeletion,
  multipleIncomingVersions,
  cleanupMinimumPrivilege,
  transientTargetRetry,
  sseFiveSecondRemoval,
  decoderImageVulnerabilityGate,
  readinessAndLogRedaction,
];
for (const scenario of scenarios) await runner.record(await scenario.run(stagingContext));

interface AcceptanceScenario {
  name: string;
  run(context: StagingContext): Promise<AcceptanceScenarioResult>;
}
interface StagingContext { baseUrl: string; adminStatePath: string; corpusLockPath: string; startedAt: string }
interface AcceptanceScenarioResult { name: string; passed: boolean; metrics: Readonly<Record<string, number | boolean | string>>; failures: readonly string[] }
```

- [ ] **Step 4: Run every local gate and the staging acceptance suite**

Run:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:security -- tests/security/decoder-isolation.test.ts tests/security/cleanup-session-policy.test.ts tests/security/decoder-image-scan.test.ts tests/security/decoder-adversarial.test.ts
pnpm test:e2e
pnpm acceptance:heavy-media -- --environment=staging --corpus=/srv/photo-live-acceptance/corpus.lock.json
```

Expected: PASS with no skipped required format, isolation, cleanup, or performance gate. The baseline environment is at least 8 vCPU, 16 GiB RAM, SSD PostgreSQL, and application/OSS in the same Region.

- [ ] **Step 5: Commit the acceptance gates and runbook**

```bash
git add apps/web/tests/e2e/large-upload.spec.ts apps/web/tests/e2e/photo-trash.spec.ts tests/perf/mixed-media.ts tests/perf/concurrent-upload.ts tests/security/decoder-adversarial.test.ts scripts/acceptance/heavy-media.ts package.json pnpm-lock.yaml docs/operations/heavy-media-runbook.md
git commit -m "test: gate heavy media production readiness"
```

## Completion Gate

Before calling this plan complete, run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, the four explicit `tests/security/**` suites, `pnpm test:e2e`, `pnpm decoder:inspect`, `pnpm security:scan-decoder-image`, `pnpm ops:config:check`, and the staging `pnpm acceptance:heavy-media` command. Confirm that the acceptance report identifies the immutable decoder digest, every required file family, 20 concurrent uploader clients, 300 concurrent SSE clients, isolated regular/RAW latency, a 500 MB interrupted upload, maximum public-removal latency with zero violations, multiple incoming versions, all tombstone targets, and no skipped security test.

## Implementation References

- Design source: `docs/superpowers/specs/2026-08-12-team-photo-live-design.md`
- Aliyun multipart upload: <https://help.aliyun.com/en/oss/user-guide/multipart-upload>
- Aliyun version listing: <https://help.aliyun.com/en/oss/developer-reference/listobjectversions>
- Aliyun versioning behavior: <https://help.aliyun.com/en/oss/user-guide/overview-78/>
- Aliyun OSS RAM prefix policies: <https://help.aliyun.com/en/oss/user-guide/ram-policy/>
- LibRaw documentation: <https://www.libraw.org/docs>
- libheif repository and security limits: <https://github.com/strukturag/libheif>
- CC0 RAW corpus: <https://raw.pixls.us/>
