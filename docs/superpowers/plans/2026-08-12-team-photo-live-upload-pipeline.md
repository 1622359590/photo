# Anonymous Upload and Standard Image Publication Implementation Plan

> Superseded for MVP execution by `2026-08-14-team-photo-album-mvp.md`; retained as a future hardening reference.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the secure JPEG/PNG/WebP path from an anonymous upload QR through exact-key OSS direct upload, version-frozen processing, automatic publication, and administrator-visible results.

**Architecture:** The Next.js API exchanges a fragment-only bootstrap code for a device-scoped HttpOnly session, creates database-owned tickets, and issues 900-second STS credentials narrowed to one random OSS object Key. Files below 20,000,000 bytes upload directly to the private versioned incoming Bucket; complete, verified callback, and a database reconciliation queue all converge on one idempotent freeze service that pins an exact source version into quarantine and atomically creates a photo and media job. A PostgreSQL-leased worker downloads the frozen version, launches a no-network decoder container, uploads attempt-specific variants, and uses a generation-fenced transaction to publish the photo and append its event change.

**Tech Stack:** Node.js >=22.12.0 <23, pnpm 10.15.1, TypeScript 5.9, Next.js 16.3 App Router, React 19.2, PostgreSQL with pg and Drizzle ORM, Aliyun OSS Browser/Node SDK with Signature V4, Sharp/libvips 8.17.2, Docker/OCI, Vitest 3.2.4, React Testing Library, and Playwright 1.55.0.

## Global Constraints

- Complete docs/superpowers/plans/2026-08-12-team-photo-live-foundation.md first. Consume DbClient, DbTransaction, and EventUploadPolicyReader from @team-photo/db; consume only the EventUploadPolicy DTO from @team-photo/contracts; consume StorageRuntimeResolver from @team-photo/oss.
- Use package scope @team-photo/* and place the only migration from this plan at packages/db/migrations/0005_upload_pipeline.sql.
- This plan accepts JPEG, PNG, and WebP only. HEIC/HEIF, TIFF, every RAW family, multipart initialization/resume, emergency cancellation, trash, permanent deletion, and lifecycle cleanup belong to the later raw-operations plan.
- This plan is the sole owner of the standard-image administrator baseline: failure listing/retry, bulk published↔hidden, exact-original download, capability display, and archive blockers. The later raw-operations plan may modify these files to extend formats and operations, but must not create a competing baseline service or routes.
- Simple Put is allowed only when declared size is strictly below 20,000,000 bytes. A file at or above 20,000,000 bytes returns MULTIPART_REQUIRED without creating a ticket.
- Business upload thresholds are decimal bytes: foundation seeds both the system setting and event default to 500,000,000 bytes, while 5,000,000,000 bytes is the non-configurable absolute ceiling for any configured hard limit. Effective bytes are min(system setting, event, token). Only multipart part sizing and upload fingerprint windows may use MiB in the later raw-operations plan.
- Bootstrap codes and upload session tokens use at least 128 bits from a CSPRNG. Store only a peppered HMAC digest, never the bearer value.
- The upload page receives its bootstrap code only from the URL Fragment, clears it with history.replaceState immediately after exchange, loads no third-party script before exchange, and sends Referrer-Policy: no-referrer plus Cache-Control: no-store.
- The anonymous session cookie is HttpOnly, Secure, SameSite=Lax, Path=/, and initially expires after 12 idle hours. Ticket creation atomically extends both stored and cookie expiry to at least acceptUntil plus ten minutes.
- Upload session states are active, draining, and revoked. Rotation prevents the old code from creating sessions and turns its existing sessions draining; draining sessions cannot create batches or tickets but can refresh and complete their own existing tickets until acceptUntil.
- Ticket acceptUntil is exactly two hours after creation. STS DurationSeconds is exactly 900 and the client refreshes when fewer than 180 seconds remain.
- Browser STS is the intersection of the upload role and a session policy allowing only PutObject, ListParts, and AbortMultipartUpload on one exact incoming object ARN. It must not permit ListObjects, ListMultipartUploads, GetObject, DeleteObject, ACL mutation, tagging, or another Key.
- Every ticket owns incoming/{randomShard}/{eventId}/{ticketId}/{uploadUuid}.{ext}. No user-controlled path, sequential ID, or original filename appears in the Key.
- incoming and publish Buckets are private and versioned. Never rely on x-oss-forbid-overwrite: versioning allows another same-Key version.
- Complete first pins the current HeadObject versionId, byte length, CRC64, and ETag in the ticket. Every later read/copy names that exact versionId; multipart ETag is never treated as an MD5.
- Quarantine and source originals remain private. Public variants contain no EXIF, XMP, IPTC, GPS, or camera serial data.
- The decoder is a per-job non-root container with no network or cloud/database credentials, read-only root filesystem, no-new-privileges, seccomp, 2 vCPU, 2 GiB memory, 256 file descriptors, 60-second wall clock, 200-megapixel ceiling, and scratch min(sourceBytes times two, 2 GiB).
- Derivative spec v1 is fixed: thumb WebP longest edge 480 quality 75; display WebP longest edge 2400 quality 82; download progressive JPEG longest edge 6000 quality 92 with 4:2:0 chroma. Preserve aspect ratio, convert to sRGB, apply orientation, and never upscale.
- Watermark, when enabled by the event snapshot, applies to display and download only; never thumb or the private original.
- Before creating a non-terminal ticket, processing photo, or queued/retry_wait media job, lock the event row with SELECT id FROM events WHERE id = $1 FOR UPDATE in the same transaction. Foundation archive uses the same lock order.
- A ticket becomes uploaded only after a frozen quarantine version exists. The same transaction creates exactly one photo per ticket and one initial media job.
- Worker leases increment generation. Heartbeats and every outcome compare job id plus generation; a stale worker cannot publish, fail, or reschedule a newer lease.
- All three required variants must validate and upload before publication. Publication, winning generation, job success, photo status/publishedAt, and photo.published event change commit in one PostgreSQL transaction.
- Public feature naming is publicDownloadEnabled. This plan does not sign public URLs; the public-gallery plan revalidates visibility and signs winning variants.
- Callback verification uses the exact raw request body and path/query string. Public-key URLs must decode to an allowlisted Alibaba Cloud HTTPS host, use no redirects, have a short timeout, and be cached. Limit the body before parsing.
- A callback is a fast hint, not the fact source. It records one reconciliation job and returns valid JSON within five seconds; OSS does not retry a failed callback, so complete and scheduled HeadObject reconciliation remain authoritative.
- Never log bootstrap codes, session tokens, STS values, permanent OSS credentials, raw callback bodies, signed URLs/query strings, original filenames, or decoder input bytes.
- Batch status is scoped to the session digest. Another device using the same QR receives 404 and never sees ticket credentials or another session's result.
- Tests that require real OSS or Linux container isolation are explicit release gates. They must not silently skip in production release CI.

---

## File Structure

~~~text
packages/contracts/src/uploads.ts
packages/contracts/src/photos.ts
packages/contracts/src/media.ts
packages/contracts/src/index.ts

packages/db/migrations/0005_upload_pipeline.sql
packages/db/src/schema/uploads.ts
packages/db/src/schema/photos.ts
packages/db/src/schema/media.ts
packages/db/src/schema/event-change-log.ts
packages/db/src/repositories/uploads.pg.ts
packages/db/src/repositories/media-jobs.pg.ts
packages/db/src/repositories/event-change-writer.ts
packages/db/src/repositories/archive-blockers.pg.ts

apps/web/src/server/composition.ts

packages/oss/src/upload-policy.ts
packages/oss/src/upload-objects.ts
packages/oss/src/callback-verifier.ts
packages/oss/src/admin-download.ts
packages/oss/src/index.ts

apps/web/src/server/uploads/upload-errors.ts
apps/web/src/server/uploads/upload-token-service.ts
apps/web/src/server/uploads/upload-session-service.ts
apps/web/src/server/uploads/upload-ticket-service.ts
apps/web/src/server/uploads/upload-completion-service.ts
apps/web/src/server/uploads/upload-reconciliation-service.ts
apps/web/src/server/uploads/qr-code-service.ts
apps/web/src/server/photos/photo-admin-service.ts

apps/web/src/app/u/[eventSlug]/page.tsx
apps/web/src/features/uploader/UploadBootstrap.tsx
apps/web/src/features/uploader/SimpleUploadQueue.tsx
apps/web/src/features/uploader/simple-upload-client.ts
apps/web/src/features/uploader/upload-api-client.ts
apps/web/src/features/uploader/upload-types.ts

apps/web/src/app/api/upload/events/[slug]/sessions/route.ts
apps/web/src/app/api/upload-batches/route.ts
apps/web/src/app/api/upload-batches/[batchId]/route.ts
apps/web/src/app/api/upload-batches/[batchId]/tickets/route.ts
apps/web/src/app/api/uploads/[uploadId]/credentials/route.ts
apps/web/src/app/api/uploads/[uploadId]/complete/route.ts
apps/web/src/app/api/oss/callback/route.ts
apps/web/src/app/api/admin/events/[eventId]/qrcodes/route.ts
apps/web/src/app/api/admin/events/[eventId]/upload-token/rotate/route.ts
apps/web/src/app/api/admin/events/[eventId]/photos/route.ts
apps/web/src/app/api/admin/events/[eventId]/photos/hide/route.ts
apps/web/src/app/api/admin/events/[eventId]/photos/restore/route.ts
apps/web/src/app/api/admin/photos/[photoId]/retry/route.ts
apps/web/src/app/api/admin/photos/[photoId]/original-download/route.ts
apps/web/src/app/api/admin/media-capabilities/route.ts

apps/worker/package.json
apps/worker/tsconfig.json
apps/worker/src/index.ts
apps/worker/src/upload-reconciler.ts
apps/worker/src/media/lease-repository.ts
apps/worker/src/media/decoder-runner.ts
apps/worker/src/media/orchestrator.ts
apps/worker/src/media/result-validator.ts
apps/worker/src/media/variant-publisher.ts

apps/decoder-sandbox/package.json
apps/decoder-sandbox/tsconfig.json
apps/decoder-sandbox/Dockerfile
apps/decoder-sandbox/src/main.ts
apps/decoder-sandbox/src/probe.ts
apps/decoder-sandbox/src/derive.ts
apps/decoder-sandbox/src/metadata-audit.ts
infra/decoder/seccomp.json

tests/fixtures/media/standard/good.jpg
tests/fixtures/media/standard/good.png
tests/fixtures/media/standard/good.webp
tests/fixtures/media/standard/gps-orientation.jpg
tests/fixtures/media/standard/truncated.jpg
tests/fixtures/media/standard/pixel-bomb.png
tests/unit/upload-contracts.test.ts
tests/unit/upload-policy.test.ts
tests/unit/upload-token-service.test.ts
tests/unit/simple-upload-client.test.ts
tests/unit/oss-callback-verifier.test.ts
tests/unit/media-result-validator.test.ts
tests/integration/upload-schema.test.ts
packages/db/tests/integration/migrations.test.ts
tests/integration/upload-session.test.ts
tests/integration/upload-ticket.test.ts
tests/integration/upload-complete.test.ts
tests/integration/upload-callback.test.ts
tests/integration/upload-reconciliation.test.ts
tests/integration/decoder-standard.test.ts
tests/integration/media-worker.test.ts
tests/integration/photo-admin.test.ts
tests/integration/archive-blockers.test.ts
tests/security/decoder-isolation.test.ts
apps/web/tests/e2e/anonymous-standard-upload.spec.ts
~~~

## Task 1: Lock Upload, Photo, Queue, and Change-Log Contracts

**Files:**
- Create: packages/contracts/src/uploads.ts
- Create: packages/contracts/src/photos.ts
- Create: packages/contracts/src/media.ts
- Modify: packages/contracts/src/index.ts
- Create: packages/db/migrations/0005_upload_pipeline.sql
- Create: packages/db/src/schema/uploads.ts
- Create: packages/db/src/schema/photos.ts
- Create: packages/db/src/schema/media.ts
- Create: packages/db/src/schema/event-change-log.ts
- Create: packages/db/src/repositories/media-attempts.pg.ts
- Modify: packages/db/src/index.ts
- Modify: package.json
- Modify: pnpm-lock.yaml
- Modify: apps/web/src/server/composition.ts
- Test: tests/unit/upload-contracts.test.ts
- Test: tests/integration/upload-schema.test.ts
- Modify: packages/db/tests/integration/migrations.test.ts

**Interfaces:**
- Consumes: DbClient, DbTransaction, and EventUploadPolicyReader from @team-photo/db; EventStatus and EventUploadPolicy DTO from @team-photo/contracts.
- Produces: every enum and DTO used by Tasks 2-9, plus tables whose unique and check constraints provide final idempotency.

- [ ] **Step 1: Write failing runtime-contract and database-constraint tests**

~~~ts
import { describe, expect, it } from "vitest";
import {
  FileDeclarationSchema,
  UploadSessionStateSchema,
  UploadTicketStatusSchema,
} from "@team-photo/contracts";

describe("upload contracts", () => {
  it.each(["active", "draining", "revoked"])("accepts session state %s", (state) => {
    expect(UploadSessionStateSchema.parse(state)).toBe(state);
  });

  it.each(["issued", "uploading", "uploaded", "expired", "aborted", "rejected"])(
    "accepts ticket status %s",
    (state) => expect(UploadTicketStatusSchema.parse(state)).toBe(state),
  );

  it("preserves declarations at the multipart boundary for the later plan", () => {
    expect(FileDeclarationSchema.parse({
      clientFileId: "f-1",
      originalName: "one.jpg",
      declaredMime: "image/jpeg",
      byteSize: 20_000_000,
      lastModified: 1,
    }).byteSize).toBe(20_000_000);
  });

  it("uses the decimal absolute upload ceiling", () => {
    const declaration = {
      clientFileId: "f-max",
      originalName: "max.jpg",
      declaredMime: "image/jpeg",
      byteSize: 5_000_000_000,
      lastModified: 1,
    } as const;
    expect(FileDeclarationSchema.parse(declaration).byteSize).toBe(5_000_000_000);
    expect(() => FileDeclarationSchema.parse({
      ...declaration,
      byteSize: 5_000_000_001,
    })).toThrow();
  });
});
~~~

~~~ts
it("enforces one photo per ticket and one initial process job per photo", async () => {
  const ticket = await seedUploadedTicket();
  await insertPhoto({ ticketId: ticket.id });
  await expect(insertPhoto({ ticketId: ticket.id })).rejects.toMatchObject({
    code: "23505",
  });
  const photo = await findPhotoByTicket(ticket.id);
  await insertMediaJob({ photoId: photo.id, type: "process" });
  await expect(insertMediaJob({ photoId: photo.id, type: "process" })).rejects.toMatchObject({
    code: "23505",
  });
});
~~~

Extend `packages/db/tests/integration/migrations.test.ts` to assert that `0005_upload_pipeline.sql` is applied after `0004_events.sql` and that `REQUIRED_SCHEMA_VERSION` used by `apps/web/src/server/composition.ts` is exactly `"0005_upload_pipeline"`.

- [ ] **Step 2: Run the focused tests and confirm missing modules/migration fail**

Run:

~~~bash
pnpm vitest run tests/unit/upload-contracts.test.ts tests/integration/upload-schema.test.ts packages/db/tests/integration/migrations.test.ts
~~~

Expected: FAIL because the contracts, migration, and schemas do not exist.

- [ ] **Step 3: Define exact public TypeScript contracts and state enums**

~~~ts
export type UploadSessionState = "active" | "draining" | "revoked";
export type UploadTicketStatus =
  | "issued"
  | "uploading"
  | "uploaded"
  | "expired"
  | "aborted"
  | "rejected";
export type PhotoStatus =
  | "processing"
  | "published"
  | "failed"
  | "unsupported"
  | "quarantined"
  | "hidden"
  | "trashed"
  | "deleted";
export type PhotoVariantKind = "thumb" | "display" | "download";
export type ProcessingSource = "full_decode" | "embedded_preview";
export type MediaJobStatus =
  | "queued"
  | "running"
  | "retry_wait"
  | "succeeded"
  | "dead";
export type EventChangeType =
  | "photo.published"
  | "photo.hidden"
  | "photo.restored"
  | "photo.trashed";

export interface FileDeclaration {
  clientFileId: string;
  originalName: string;
  declaredMime: "image/jpeg" | "image/png" | "image/webp";
  byteSize: number;
  lastModified: number;
}

export interface TemporaryOssCredentials {
  accessKeyId: string;
  accessKeySecret: string;
  securityToken: string;
  expiresAt: string;
  durationSeconds: 900;
}

export interface OssCallbackParameters {
  callback: string;
  callbackVar: string;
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
}

export interface ExactObjectVersion {
  bucket: string;
  key: string;
  versionId: string;
  byteSize: number;
  crc64: string;
  etag: string;
  lastModified: Date;
}
~~~

~~~ts
export interface PublishedVariantInput extends ExactObjectVersion {
  kind: PhotoVariantKind;
  contentType: "image/webp" | "image/jpeg";
  width: number;
  height: number;
}

export interface PublishedPhoto {
  id: string;
  eventId: string;
  status: "published";
  displayNumber: number;
  width: number;
  height: number;
  activeGeneration: bigint;
  publishedAt: Date;
}

export interface MediaJobLease {
  jobId: string;
  photoId: string;
  eventId: string;
  generation: bigint;
  attempt: number;
  leaseExpiresAt: Date;
  frozenObject: ExactObjectVersion;
  decoderImageDigest: string;
}
~~~

- [ ] **Step 4: Add migration invariants, indexes, and future nullable multipart columns**

Create enums/check constraints matching the TypeScript unions. Create upload_tokens, upload_sessions, upload_batches, upload_tickets, photos, photo_variants, media_jobs, upload_reconcile_jobs, event_change_counters, and event_change_log. Before this task's first migration command, add root `db:migrate:test` and `db:reset:test` scripts that call the `@team-photo/db` migration/test-reset entry points; this task owns the root manifest and lockfile changes for those commands.

Required upload_tickets columns include id, public_id, batch_id, session_id, event_id, storage_config_version_id, source_bucket, source_prefix, source_key, quarantine_bucket, quarantine_key, declared_name, normalized_basename, declared_mime, declared_bytes, accept_until, status, selected_source_version_id, selected_source_bytes, selected_source_crc64, selected_source_etag, selected_source_last_modified, frozen_version_id, frozen_bytes, frozen_crc64, frozen_etag, frozen_last_modified, oss_multipart_upload_id nullable, multipart_initialized_at nullable, callback_seen_at, completed_at, and timestamps.

Required photos columns include id, ticket_id unique, event_id, display_number, original_filename, normalized_basename, status, pre_trash_state nullable for the later plan, source_width, source_height, width, height, captured_at, processing_source, active_generation, published_at, hidden_at, trashed_at nullable, error_code, error_summary, decoder_image_digest, and timestamps. Width, height, processing_source, active_generation, and published_at are nullable while processing and become non-null together when status becomes published.

Required photo_variants columns include photo_id, generation, attempt, kind, bucket, object_key, version_id, content_type, width, height, byte_size, crc64, etag, created_at, with unique(photo_id, generation, kind).

Create the base `media_attempt_objects` ledger now, before any standard-image worker can write publish objects: id, event_id, photo_id, job_id, worker_id, lease_generation, attempt, variant, storage_config_version_id, bucket, object_key, object_version_id nullable, byte_size/crc64/etag nullable, state `reserved|stored|cleanup_pending|deleted`, and timestamps. Make `(job_id, lease_generation, attempt, variant)` and `(storage_config_version_id, bucket, object_key)` unique. The later raw plan adds `photo_deletion_generation` and queue/deletion fencing but does not recreate this table.

Required media_jobs columns include photo_id, type, status, generation bigint default zero, attempt, available_at, lease_owner, lease_expires_at, last_error_code, last_error_summary, decoder_image_digest, and timestamps, with unique(photo_id, type).

Add unique(event_id, display_number), unique(source_bucket, source_key), indexes for session batches, ticket reconciliation, admin failure filtering, runnable jobs ordered by available_at/id, and published ordering. Do not add multipart behavior.

In the same task, set `REQUIRED_SCHEMA_VERSION = "0005_upload_pipeline"` in `apps/web/src/server/composition.ts` and update `packages/db/tests/integration/migrations.test.ts` so application startup and the explicit migration inventory both require `0001_core, 0002_admin, 0003_storage, 0004_events, 0005_upload_pipeline` in that order. The migration, composition gate, and migration test must land in one commit.

- [ ] **Step 5: Apply the migration and run schema/type checks**

Run:

~~~bash
pnpm db:migrate:test
pnpm vitest run tests/unit/upload-contracts.test.ts tests/integration/upload-schema.test.ts packages/db/tests/integration/migrations.test.ts
pnpm typecheck
~~~

Expected: PASS; a 20,000,000-byte declaration remains representable for the later multipart plan, nullable multipart fields accept null, duplicate ticket/photo/job relations fail, migration 0005 is ordered and required by composition, and all imports use @team-photo/*.

- [ ] **Step 6: Commit the durable model**

~~~bash
git add package.json pnpm-lock.yaml packages/contracts packages/db/migrations/0005_upload_pipeline.sql packages/db/src/schema packages/db/src/repositories/media-attempts.pg.ts packages/db/src/index.ts packages/db/tests/integration/migrations.test.ts apps/web/src/server/composition.ts tests/unit/upload-contracts.test.ts tests/integration/upload-schema.test.ts
git commit -m "feat: define anonymous upload pipeline state"
~~~

## Task 2: Exchange Fragment Bootstrap Codes and Maintain Dual QR Lifecycles

**Files:**
- Modify: apps/web/package.json
- Modify: pnpm-lock.yaml
- Create: apps/web/src/server/uploads/upload-errors.ts
- Create: apps/web/src/server/uploads/upload-token-service.ts
- Create: apps/web/src/server/uploads/upload-session-service.ts
- Create: apps/web/src/server/uploads/qr-code-service.ts
- Create: apps/web/src/app/api/upload/events/[slug]/sessions/route.ts
- Create: apps/web/src/app/api/admin/events/[eventId]/qrcodes/route.ts
- Create: apps/web/src/app/api/admin/events/[eventId]/upload-token/rotate/route.ts
- Create: apps/web/src/app/u/[eventSlug]/page.tsx
- Create: apps/web/src/features/uploader/UploadBootstrap.tsx
- Modify: apps/web/src/server/env.ts
- Modify: apps/web/src/server/composition.ts
- Modify: .env.example
- Create: packages/db/src/repositories/uploads.pg.ts
- Modify: packages/db/src/index.ts
- Test: tests/unit/upload-token-service.test.ts
- Test: tests/integration/upload-session.test.ts
- Test: apps/web/tests/e2e/anonymous-standard-upload.spec.ts

**Interfaces:**
- Consumes: foundation admin authorization; `EventUploadPolicyReader.findBySlug(slug, tx?)`, DbClient, and DbTransaction from @team-photo/db; EventUploadPolicy DTO from @team-photo/contracts; events table and audit writer.
- Produces: createEventQrCodes(), rotateUploadToken(), exchangeBootstrapCode(), resolveUploadSession(), and the anonymous upload_session cookie.

- [ ] **Step 1: Write failing token, rotation, isolation, and response-header tests**

~~~ts
it("stores only a peppered HMAC and creates a device-scoped session", async () => {
  const issued = await issueUploadToken({ eventId, expiresAt, actor: admin });
  expect(issued.bootstrapCode).toHaveLength(43);
  expect(await rawTokenRow(issued.tokenId)).not.toContain(issued.bootstrapCode);
  const first = await exchangeBootstrapCode({
    slug,
    bootstrapCode: issued.bootstrapCode,
    userAgentHash: "ua-1",
    now,
  });
  expect(first.session.state).toBe("active");
  expect(first.cookie.httpOnly).toBe(true);
});

it("requires an upload-only HMAC pepper distinct from other security domains", () => {
  const parsed = parseServerEnv(validEnv());
  expect(parsed.UPLOAD_TOKEN_HMAC_PEPPER_B64).not.toBe(parsed.ADMIN_SESSION_PEPPER);
  expect(() => parseServerEnv(without("UPLOAD_TOKEN_HMAC_PEPPER_B64")))
    .toThrowError("UPLOAD_TOKEN_HMAC_PEPPER_B64");
});

it("rotates upload QR without changing the view URL", async () => {
  const tokenExpiresAt = plusDays(now, 7);
  const before = await createEventQrCodes({ eventId, origin, tokenExpiresAt, actor: admin });
  const after = await rotateUploadToken({ eventId, origin, tokenExpiresAt, actor: admin, now });
  expect(after.viewUrl).toBe(before.viewUrl);
  expect(after.uploadUrl).not.toBe(before.uploadUrl);
  await expect(exchange(before.uploadUrl)).rejects.toMatchObject({ code: "UPLOAD_CODE_REVOKED" });
  expect((await loadSessionCreatedBy(before.tokenId)).state).toBe("draining");
});

it("allows one active code to create isolated sessions on two devices", async () => {
  const issued = await issueUploadToken({ eventId, expiresAt, actor: admin });
  const a = await exchangeOnDevice(issued.bootstrapCode, "device-a");
  const b = await exchangeOnDevice(issued.bootstrapCode, "device-b");
  expect(a.session.id).not.toBe(b.session.id);
  expect(a.session.tokenId).toBe(b.session.tokenId);
});

it("slides idle expiry without shortening a ticket expiry floor", async () => {
  const session = await seedSession({ expiresAt: plusHours(now, 12) });
  await seedTicket(session.id, { acceptUntil: plusHours(now, 20) });
  await resolveUploadSession({ cookieValue: session.cookie, now: plusHours(now, 1), touchIdleExpiry: true });
  expect((await loadSession(session.id)).expiresAt).toEqual(plusMinutes(plusHours(now, 20), 10));
});

it("serves an uncacheable, no-referrer bootstrap page", async () => {
  const response = await request.get("/u/summer-party");
  expect(response.headers["cache-control"]).toContain("no-store");
  expect(response.headers["referrer-policy"]).toBe("no-referrer");
  expect(response.text).not.toContain("googletag");
});
~~~

- [ ] **Step 2: Run token/session tests and verify missing services fail**

Run:

~~~bash
pnpm vitest run tests/unit/upload-token-service.test.ts tests/integration/upload-session.test.ts
pnpm playwright test apps/web/tests/e2e/anonymous-standard-upload.spec.ts --grep "clears fragment"
~~~

Expected: FAIL because the token/session/QR services and upload page do not exist.

- [ ] **Step 3: Implement opaque-code hashing and exact QR contracts**

~~~ts
export interface EventQrCodes {
  viewUrl: string;
  uploadUrl: string;
  viewQrSvg: string;
  uploadQrSvg: string;
  uploadTokenId: string;
  uploadTokenExpiresAt: Date;
}

export function generateOpaqueToken(randomBytes: (size: number) => Uint8Array): string;
export function digestOpaqueToken(value: string, pepper: Uint8Array): string;
export function renderQrSvg(value: string): string;

export async function createEventQrCodes(input: {
  eventId: string;
  origin: URL;
  tokenExpiresAt: Date;
  actor: AdminPrincipal;
}): Promise<EventQrCodes>;

export async function rotateUploadToken(input: {
  eventId: string;
  origin: URL;
  tokenExpiresAt: Date;
  actor: AdminPrincipal;
  now: Date;
}): Promise<EventQrCodes>;
~~~

Use 32 random bytes encoded base64url without padding. Add a required 32-byte base64 `UPLOAD_TOKEN_HMAC_PEPPER_B64` to `apps/web/src/server/env.ts` and `.env.example`, inject it through composition, and reject missing, malformed, or equal-to-administrator/visitor pepper values at startup. Compute HMAC-SHA-256 with that upload-only deployment pepper and compare digests in constant time; use an explicit context label to separate bootstrap-code and session-bearer digests. The view URL is /a/{slug}; the upload URL is /u/{slug}#code={opaqueCode}. Add exact `qrcode@1.5.4` and `@types/qrcode@1.5.6` directly to `@team-photo/web` and regenerate the lockfile; render deterministic SVG QR values on the server with no remote image/font dependency, a fixed viewBox, and XML-escaped embedded labels. The later public-gallery plan reuses these already locked packages for the viewing-share QR and must not reinstall another version. Rotation locks the event and old active token, revokes the token, changes only sessions derived from it from active to draining, inserts the new token, and writes the audit entry in one transaction.

- [ ] **Step 4: Implement session exchange, cookie policy, and fragment removal**

~~~ts
export interface UploadRulesDto {
  eventName: string;
  eventStatus: "live";
  acceptUploads: true;
  uploadStartsAt: string | null;
  uploadEndsAt: string | null;
  maxFileBytes: number;
  simplePutMaxExclusiveBytes: 20_000_000;
  acceptedMimeTypes: readonly ["image/jpeg", "image/png", "image/webp"];
}

export interface BootstrapExchangeResult {
  sessionExpiresAt: string;
  rules: UploadRulesDto;
}

export async function exchangeBootstrapCode(input: {
  slug: string;
  bootstrapCode: string;
  userAgentHash: string;
  ip: string;
  now: Date;
}): Promise<{ body: BootstrapExchangeResult; cookie: UploadSessionCookie }>;

export async function resolveUploadSession(input: {
  cookieValue: string;
  now: Date;
  touchIdleExpiry: boolean;
}): Promise<UploadSessionPrincipal | null>;
~~~

Exchange validates slug/token association, token expiry/revocation, event status live, acceptUploads, and time window. Insert a new device-scoped session with a fresh random bearer cookie and stored digest. Return stable errors for invalid, expired, revoked, window-closed, and event-not-live cases. Session resolution compares the cookie digest in constant time, rejects expired/revoked rows, and on an owned API request slides idle expiry to now plus 12 hours without ever shortening the latest ticket floor of acceptUntil plus ten minutes.

UploadBootstrap reads location.hash locally, POSTs the code, and calls history.replaceState with pathname plus search in a finally block after the request has copied the code into memory. It never stores the code in localStorage, sessionStorage, IndexedDB, analytics, React query keys, or error messages.

- [ ] **Step 5: Verify rotation concurrency, headers, cookie flags, and session privacy**

Run:

~~~bash
pnpm vitest run tests/unit/upload-token-service.test.ts tests/integration/upload-session.test.ts
pnpm playwright test apps/web/tests/e2e/anonymous-standard-upload.spec.ts --grep "bootstrap|rotation|headers"
pnpm typecheck
~~~

Expected: PASS; concurrent rotations leave exactly one active token, old sessions are draining, view URLs are unchanged, and browser history/referer contain no code.

- [ ] **Step 6: Commit anonymous session and QR lifecycle**

~~~bash
git add apps/web/package.json pnpm-lock.yaml apps/web/src/server/uploads apps/web/src/server/env.ts apps/web/src/server/composition.ts .env.example apps/web/src/app/u apps/web/src/app/api/upload/events apps/web/src/app/api/admin/events apps/web/src/features/uploader/UploadBootstrap.tsx packages/db/src/repositories/uploads.pg.ts packages/db/src/index.ts tests
git commit -m "feat: exchange upload qr codes for anonymous sessions"
~~~

## Task 3: Create Owned Batches, Exact-Key Tickets, and 15-Minute STS

**Files:**
- Create: apps/web/src/server/uploads/upload-ticket-service.ts
- Create: apps/web/src/app/api/upload-batches/route.ts
- Create: apps/web/src/app/api/upload-batches/[batchId]/route.ts
- Create: apps/web/src/app/api/upload-batches/[batchId]/tickets/route.ts
- Create: apps/web/src/app/api/uploads/[uploadId]/credentials/route.ts
- Create: packages/oss/src/upload-policy.ts
- Modify: packages/oss/src/index.ts
- Modify: packages/db/src/repositories/uploads.pg.ts
- Modify: packages/db/src/index.ts
- Test: tests/unit/upload-policy.test.ts
- Test: tests/integration/upload-ticket.test.ts

**Interfaces:**
- Consumes: EventUploadPolicyReader.findBySlug(slug, tx?) from @team-photo/db, EventUploadPolicy DTO from @team-photo/contracts, StorageRuntimeResolver.resolve(versionId), active/draining session rows, and Task 1 upload contracts.
- Produces: createUploadBatch(), issueUploadTickets(), refreshTicketCredentials(), getOwnedBatch(), and buildExactUploadSessionPolicy().

- [ ] **Step 1: Write failing exact-policy, size-boundary, ownership, and expiry tests**

~~~ts
it("allows upload operations on one exact object ARN and nothing broader", () => {
  const key = "incoming/a1/event-1/ticket-1/random.jpg";
  const policy = buildExactUploadSessionPolicy({ bucket: "incoming-private", key });
  expect(policy.Statement).toEqual([{
    Effect: "Allow",
    Action: ["oss:PutObject", "oss:ListParts", "oss:AbortMultipartUpload"],
    Resource: ["acs:oss:*:*:incoming-private/" + key],
  }]);
  expect(JSON.stringify(policy)).not.toContain("incoming-private/*");
  expect(JSON.stringify(policy)).not.toContain("oss:GetObject");
  expect(JSON.stringify(policy)).not.toContain("oss:ListMultipartUploads");
});

it.each([20_000_000, 20_000_001])(
  "does not create a simple ticket for %d bytes",
  async (byteSize) => {
    await expect(issueOne({ byteSize })).rejects.toMatchObject({ code: "MULTIPART_REQUIRED" });
    expect(await countTickets()).toBe(0);
  },
);

it("uses the decimal default and rejects above the hard limit before routing", async () => {
  expect((await loadEventUploadPolicy(eventWithoutOverride)).maxFileBytes).toBe(500_000_000);
  await expect(issueOne({ byteSize: 5_000_000_001 }))
    .rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  expect(await countTickets()).toBe(0);
});

it("extends session expiry beyond its latest ticket in the same transaction", async () => {
  const result = await issueOne({ byteSize: 1024, now });
  const session = await loadSession(result.sessionId);
  expect(session.expiresAt.getTime()).toBeGreaterThanOrEqual(
    result.acceptUntil.getTime() + 10 * 60_000,
  );
});

it("hides another device batch as 404", async () => {
  const batch = await createUploadBatch(sessionA);
  await expect(getOwnedBatch({ sessionDigest: sessionB.digest, batchId: batch.id }))
    .rejects.toMatchObject({ code: "NOT_FOUND" });
});
~~~

- [ ] **Step 2: Run ticket and policy tests and verify the expected failures**

Run:

~~~bash
pnpm vitest run tests/unit/upload-policy.test.ts tests/integration/upload-ticket.test.ts
~~~

Expected: FAIL because no exact session policy or ticket service exists.

- [ ] **Step 3: Implement validation, random Keys, event lock order, and ticket creation**

~~~ts
export interface CreateUploadBatchInput {
  sessionDigest: string;
  eventSlug: string;
  now: Date;
}

export interface IssueUploadTicketsInput {
  sessionDigest: string;
  batchId: string;
  files: readonly FileDeclaration[];
  ip: string;
  now: Date;
}

export interface IssuedUploadTickets {
  batchId: string;
  results: readonly (
    | { clientFileId: string; ok: true; ticket: UploadTicketView }
    | { clientFileId: string; ok: false; errorCode: string; nextAction: string }
  )[];
  sessionExpiresAt: string;
}

export async function createUploadBatch(
  input: CreateUploadBatchInput,
): Promise<{ batchId: string; createdAt: string }>;

export async function issueUploadTickets(
  input: IssueUploadTicketsInput,
): Promise<IssuedUploadTickets>;
~~~

Normalize original metadata with Unicode NFC, strip directory components, cap the stored filename at 255 UTF-8 bytes, and derive a lower-cased normalizedBasename for search. Never derive the object suffix or Key path from an unchecked name; map the three accepted MIME/extension pairs to jpg, png, or webp.

Inside the ticket transaction: lock the event row first, then session and batch; re-read EventUploadPolicy; require session active; enforce upload window, per-token count/byte policy, rate limits, effective maximum, non-empty batch, and a strict maximum of 100 declarations per call. Resolve a missing event override to 500,000,000 bytes, clamp every configured value to the 5,000,000,000-byte absolute ceiling, and return FILE_TOO_LARGE before deciding simple versus multipart when a declaration exceeds the effective maximum. Validate declarations independently and return a result union in original order so an invalid file cannot cancel legal siblings; batch-wide rate/count/byte exhaustion remains one request error. Allocate ticket UUIDs and independent 128-bit random upload UUIDs only for valid files. Set sourcePrefix to the ticket directory with trailing slash and sourceKey to its only allowed object. Set acceptUntil to now plus two hours and extend session expiry to max(existing, acceptUntil plus ten minutes).

The tickets route must renew the HttpOnly cookie expiry to the same committed session expiry. If the response cannot be sent, the database extension remains authoritative and the next owned request reissues the cookie. FileDeclaration stays format-capable up to the 5,000,000,000-byte absolute ceiling; assertSimplePutEligible() is the service guard that returns MULTIPART_REQUIRED before any ticket insert at 20,000,000 bytes or above.

- [ ] **Step 4: Issue and refresh 900-second credentials without widening ownership**

~~~ts
export interface ExactUploadGrant {
  bucket: string;
  key: string;
  endpoint: string;
  region: string;
  credentials: TemporaryOssCredentials;
  callback: OssCallbackParameters;
}

export function buildExactUploadSessionPolicy(input: {
  bucket: string;
  key: string;
}): RamPolicyDocument;

export async function refreshTicketCredentials(input: {
  sessionDigest: string;
  uploadPublicId: string;
  now: Date;
}): Promise<ExactUploadGrant>;
~~~

Resolve the ticket's immutable storageConfigVersionId server-side. AssumeRole uses DurationSeconds 900, a role-session name containing only a non-secret ticket identifier, and the exact policy. Never return the long-term credential. Insert a ticket as issued; after AssumeRole succeeds, CAS it to uploading. If AssumeRole fails, keep issued so the owner can retry the credentials endpoint without minting another ticket. Refresh locks the event, session, and ticket; requires matching ownership, not revoked, status issued/uploading, and now before acceptUntil. Draining is allowed only for this existing ticket. Do not reapply the current live/upload window to an already-issued ticket: ended or paused events retain their two-hour completion grace. Refresh never changes Key or creates another ticket.

- [ ] **Step 5: Verify negative permissions with fake and real OSS gates**

Run:

~~~bash
pnpm vitest run tests/unit/upload-policy.test.ts tests/integration/upload-ticket.test.ts
pnpm test:integration
OSS_UPLOAD_ACCEPTANCE=1 pnpm vitest run tests/integration/upload-ticket.test.ts --testNamePattern "real STS"
~~~

Expected: unit/integration PASS. The explicit real-OSS gate proves exact-Key Put succeeds and List/Get/Delete/other-Key Put/ListMultipartUploads fail with AccessDenied.

- [ ] **Step 6: Commit tickets and STS**

~~~bash
git add apps/web/src/server/uploads/upload-ticket-service.ts apps/web/src/app/api/upload-batches apps/web/src/app/api/uploads packages/oss/src/upload-policy.ts packages/oss/src/index.ts packages/db/src/repositories/uploads.pg.ts packages/db/src/index.ts tests/unit/upload-policy.test.ts tests/integration/upload-ticket.test.ts
git commit -m "feat: issue exact-key oss upload tickets"
~~~

## Task 4: Upload JPEG, PNG, and WebP with Simple Put

**Files:**
- Modify: apps/web/package.json
- Modify: pnpm-lock.yaml
- Create: apps/web/src/features/uploader/upload-types.ts
- Create: apps/web/src/features/uploader/upload-api-client.ts
- Create: apps/web/src/features/uploader/simple-upload-client.ts
- Create: apps/web/src/features/uploader/SimpleUploadQueue.tsx
- Modify: apps/web/src/app/u/[eventSlug]/page.tsx
- Test: tests/unit/simple-upload-client.test.ts
- Modify: apps/web/tests/e2e/anonymous-standard-upload.spec.ts

**Interfaces:**
- Consumes: BootstrapExchangeResult, UploadTicketView, ExactUploadGrant, batch/ticket/refresh/complete routes.
- Produces: uploadSimpleFile(), SimpleUploadQueue state, per-file retry, and refresh-safe direct upload.

- [ ] **Step 1: Write failing threshold, progress, retry, and secret-persistence tests**

~~~ts
it("uses PutObject for a file below 20,000,000 bytes and reports monotonic progress", async () => {
  const progress: number[] = [];
  await uploadSimpleFile({
    file: fakeFile({ type: "image/jpeg", size: 19_999_999 }),
    ticket,
    oss: fakeOss,
    onProgress: (value) => progress.push(value.loadedBytes),
    signal: new AbortController().signal,
  });
  expect(fakeOss.putCalls).toHaveLength(1);
  expect(progress).toEqual([...progress].sort((a, b) => a - b));
  expect(progress.at(-1)).toBe(19_999_999);
});

it("never invokes multipart or stores credentials", async () => {
  await expect(uploadSimpleFile(inputWithSize(20_000_000)))
    .rejects.toMatchObject({ code: "MULTIPART_REQUIRED" });
  expect(fakeOss.multipartCalls).toHaveLength(0);
  expect(JSON.stringify(fakeIndexedDb.dump())).not.toContain("accessKeySecret");
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
});

it("marks only the failed file and retries with the same ticket", async () => {
  fakeOss.failPutOnce("up-2");
  await queue.add([fileOne, fileTwo]);
  expect(queue.snapshot().files.map((file) => file.state)).toEqual(["published", "failed"]);
  await queue.retry("client-2");
  expect(fakeApi.ticketRequestsFor("client-2")).toBe(1);
  expect(queue.snapshot().files[1].state).toBe("published");
});
~~~

- [ ] **Step 2: Run browser-client tests and confirm missing implementation fails**

Run:

~~~bash
pnpm vitest run tests/unit/simple-upload-client.test.ts
pnpm playwright test apps/web/tests/e2e/anonymous-standard-upload.spec.ts --grep "per-file"
~~~

Expected: FAIL because the simple uploader and queue do not exist.

- [ ] **Step 3: Implement a narrow OSS Browser adapter and upload flow**

~~~ts
export interface SimpleUploadProgress {
  loadedBytes: number;
  totalBytes: number;
  ratio: number;
}

export interface SimplePutPort {
  put(input: {
    bucket: string;
    key: string;
    file: File;
    credentials: TemporaryOssCredentials;
    callback: OssCallbackParameters;
    signal: AbortSignal;
    onProgress: (loaded: number, total: number) => void;
  }): Promise<{ etag: string; requestId: string }>;
}

export async function uploadSimpleFile(input: {
  file: File;
  ticket: UploadTicketView;
  oss: SimplePutPort;
  onProgress: (value: SimpleUploadProgress) => void;
  signal: AbortSignal;
}): Promise<void>;
~~~

Add exact `ali-oss@6.23.0` as a direct runtime dependency of `@team-photo/web` and regenerate `pnpm-lock.yaml`; the browser adapter may not rely on `@team-photo/oss`'s transitive dependency. Construct the ali-oss client in memory with authorizationV4 true. Configure the exact Region/Endpoint/Bucket from the ticket grant. Send the server-generated callback/callback-var unchanged, but never treat callback custom fields as trusted. Do not request an object ACL, public-read, tagging, or KMS headers that require extra STS permissions. Do not treat CallbackFailed/HTTP 203 as an upload failure: call the application complete endpoint because OSS may already store the object.

- [ ] **Step 4: Implement per-file UI states and current-session batch recovery**

~~~ts
export type UploadFileState =
  | "validating"
  | "ticketing"
  | "uploading"
  | "confirming"
  | "processing"
  | "published"
  | "failed"
  | "unsupported"
  | "quarantined";

export interface UploadFileView {
  clientFileId: string;
  name: string;
  state: UploadFileState;
  progress: number;
  uploadPublicId: string | null;
  photoId: string | null;
  displayNumber: number | null;
  errorCode: string | null;
  nextAction: "retry" | "select_smaller_file" | "contact_admin" | null;
}
~~~

Validate each file separately; one invalid or failed file does not cancel siblings. Limit device-side concurrency to three files. Refresh STS only for the same owned ticket when its expiry is within 180 seconds. A page refresh calls GET batch using the HttpOnly cookie and reconstructs only server-side ticket/processing results; no STS history is returned.

- [ ] **Step 5: Verify mobile upload, callback failure, and privacy behavior**

Run:

~~~bash
pnpm vitest run tests/unit/simple-upload-client.test.ts
pnpm playwright test apps/web/tests/e2e/anonymous-standard-upload.spec.ts --grep "simple Put|callback failure|session isolation"
pnpm typecheck
~~~

Expected: PASS; JPEG/PNG/WebP below the threshold reach confirming, HTTP 203 still invokes complete, and a second browser context cannot restore the first context's batch.

- [ ] **Step 6: Commit the simple direct uploader**

~~~bash
git add apps/web/package.json pnpm-lock.yaml apps/web/src/features/uploader apps/web/src/app/u tests/unit/simple-upload-client.test.ts apps/web/tests/e2e/anonymous-standard-upload.spec.ts
git commit -m "feat: upload standard images directly to oss"
~~~

## Task 5: Pin HeadObject Version and Freeze One Exact Source

**Files:**
- Create: packages/oss/src/upload-objects.ts
- Modify: packages/oss/src/index.ts
- Create: apps/web/src/server/uploads/upload-completion-service.ts
- Create: apps/web/src/app/api/uploads/[uploadId]/complete/route.ts
- Modify: packages/db/src/repositories/uploads.pg.ts
- Create: packages/db/src/repositories/media-jobs.pg.ts
- Modify: packages/db/src/index.ts
- Test: tests/integration/upload-complete.test.ts

**Interfaces:**
- Consumes: ExactObjectVersion, owned ticket/session rows, StorageRuntimeResolver, DbTransaction, events/photos/media schemas.
- Produces: headCurrentObject(), freezeExactObject(), completeOwnedUpload(), reconcileTicketObject(), and exactly-once photo/job creation.

- [ ] **Step 1: Write failing mismatch, overwrite, idempotency, and transaction tests**

~~~ts
it("rejects an object whose current length differs from the ticket", async () => {
  const ticket = await seedTicket({ declaredBytes: 100 });
  fakeOss.headCurrent.mockResolvedValue(objectVersion({ byteSize: 99 }));
  await expect(completeOwnedUpload(owned(ticket))).rejects.toMatchObject({
    code: "OBJECT_SIZE_MISMATCH",
  });
  expect(await findPhotoByTicket(ticket.id)).toBeNull();
});

it("processes the pinned source version after the browser overwrites its Key", async () => {
  const ticket = await uploadVersion("first");
  fakeOss.afterHead = () => uploadSameKeyVersion("second");
  const result = await completeOwnedUpload(owned(ticket));
  expect(fakeOss.copySource).toMatchObject({
    key: ticket.sourceKey,
    versionId: "version-first",
  });
  expect(result.frozenObject.crc64).toBe(crc64("first"));
});

it("returns the same photo for duplicate complete and callback reconciliation", async () => {
  const first = await Promise.all([
    completeOwnedUpload(owned(ticket)),
    reconcileTicketObject({ ticketId: ticket.id, now }),
  ]);
  expect(new Set(first.map((value) => value.photoId)).size).toBe(1);
  expect(await countPhotosForTicket(ticket.id)).toBe(1);
  expect(await countProcessJobsForTicket(ticket.id)).toBe(1);
});

it("rolls back ticket, photo, and job together", async () => {
  failNextMediaJobInsert();
  await expect(completeOwnedUpload(owned(ticket))).rejects.toThrow();
  expect((await loadTicket(ticket.id)).status).not.toBe("uploaded");
  expect(await findPhotoByTicket(ticket.id)).toBeNull();
});
~~~

- [ ] **Step 2: Run complete integration tests and verify missing ports fail**

Run:

~~~bash
pnpm vitest run tests/integration/upload-complete.test.ts
~~~

Expected: FAIL because exact-version Head/copy and completion transactions do not exist.

- [ ] **Step 3: Implement exact OSS metadata and copy ports**

~~~ts
export interface UploadObjectPort {
  headCurrentObject(input: {
    bucket: string;
    key: string;
  }): Promise<ExactObjectVersion>;
  headObjectVersion(input: {
    bucket: string;
    key: string;
    versionId: string;
  }): Promise<ExactObjectVersion>;
  copyObjectVersion(input: {
    source: ExactObjectVersion;
    destinationBucket: string;
    destinationKey: string;
  }): Promise<ExactObjectVersion>;
}

export async function freezeExactObject(input: {
  port: UploadObjectPort;
  source: ExactObjectVersion;
  destinationBucket: string;
  destinationKey: string;
}): Promise<ExactObjectVersion>;
~~~

Head must return a non-empty x-oss-version-id because the validated storage config requires versioning. Parse Content-Length and x-oss-hash-crc64ecma as decimal strings without Number precision loss; preserve the quoted ETag only as an opaque comparison token and parse Last-Modified as an absolute Date.

Copy sets x-oss-copy-source to the URL-encoded source Key plus versionId, and requires oss:GetObjectVersion on the source and oss:PutObject on quarantine. If a prior crash left the deterministic quarantine Key, Head its current version and reuse it only when byte size and CRC64 equal the selected source. Never use destination overwrite prevention as an idempotency guarantee.

- [ ] **Step 4: Implement durable selection and the final atomic state transition**

~~~ts
export interface CompletedUpload {
  uploadPublicId: string;
  ticketStatus: "uploaded";
  photoId: string;
  photoStatus: "processing";
  displayNumber: number;
  frozenObject: ExactObjectVersion;
}

export async function completeOwnedUpload(input: {
  sessionDigest: string;
  uploadPublicId: string;
  now: Date;
}): Promise<CompletedUpload>;

export async function reconcileTicketObject(input: {
  ticketId: string;
  now: Date;
}): Promise<CompletedUpload>;
~~~

Both entry points call one internal completeTicket(ticketId, ownershipMode, now). First transaction locks event then ticket, validates owner when required, requires now no later than acceptUntil, and either returns the prior completion or stores the selected current source version metadata. Selection is immutable after first write.

For the browser-owned entry point, require the matching session to be active or draining; revoked always fails. Do not require the event to remain live or acceptUploads to remain true, because normal rotation, pause, or ended status preserves an issued ticket's grace period.

Second transaction again locks event then ticket, copies or reuses only the selected source version, validates frozen metadata, sets ticket uploaded, allocates a monotonically increasing non-reused displayNumber, inserts photo status processing, inserts media job status queued generation zero, and marks any reconcile job succeeded. Unique constraints turn a race into a read-back of the existing photo. Never process the source Key's later current version.

- [ ] **Step 5: Run idempotency, overwrite, permission, and rollback gates**

Run:

~~~bash
pnpm vitest run tests/integration/upload-complete.test.ts
pnpm test:integration
OSS_UPLOAD_ACCEPTANCE=1 pnpm vitest run tests/integration/upload-complete.test.ts --testNamePattern "versioned Bucket"
~~~

Expected: PASS; later overwrites cannot alter the frozen CRC64/version, duplicate callers produce one photo/job, and DB injection failure exposes no processing photo.

- [ ] **Step 6: Commit exact-version completion**

~~~bash
git add packages/oss/src/upload-objects.ts packages/oss/src/index.ts apps/web/src/server/uploads/upload-completion-service.ts apps/web/src/app/api/uploads packages/db/src/repositories packages/db/src/index.ts tests/integration/upload-complete.test.ts
git commit -m "feat: freeze exact uploaded object versions"
~~~

## Task 6: Verify OSS Callbacks and Reconcile Missing Notifications

**Files:**
- Create: packages/oss/src/callback-verifier.ts
- Modify: packages/oss/src/index.ts
- Create: apps/web/src/server/uploads/upload-reconciliation-service.ts
- Create: apps/web/src/app/api/oss/callback/route.ts
- Create: apps/worker/package.json
- Modify: pnpm-lock.yaml
- Create: apps/worker/tsconfig.json
- Create: apps/worker/src/upload-reconciler.ts
- Create: apps/worker/src/index.ts
- Modify: packages/db/src/repositories/uploads.pg.ts
- Modify: packages/db/src/index.ts
- Test: tests/unit/oss-callback-verifier.test.ts
- Test: tests/integration/upload-callback.test.ts
- Test: tests/integration/upload-reconciliation.test.ts

**Interfaces:**
- Consumes: completeTicket/reconcileTicketObject from Task 5 and upload_reconcile_jobs from Task 1.
- Produces: verifyOssCallback(), recordVerifiedCallback(), leaseUploadReconciliation(), and scheduled HeadObject repair.

- [ ] **Step 1: Write failing signature, SSRF, body-limit, forgery, and duplicate tests**

~~~ts
it("verifies the exact raw bytes and rejects a one-byte mutation", async () => {
  const valid = await signedCallback({ body: Buffer.from("bucket=incoming&object=exact.jpg") });
  await expect(verifyOssCallback(valid)).resolves.toMatchObject({ verified: true });
  await expect(verifyOssCallback({ ...valid, rawBody: Buffer.from("bucket=incoming&object=other.jpg") }))
    .rejects.toMatchObject({ code: "OSS_CALLBACK_BAD_SIGNATURE" });
});

it.each([
  "http://gosspublic.alicdn.com/callback_pub_key_v1.pem",
  "https://evil.example/key.pem",
  "https://gosspublic.alicdn.com.evil.example/key.pem",
  "https://127.0.0.1/key.pem",
])("rejects public-key URL %s", async (decodedUrl) => {
  await expect(verifyWithPublicKeyUrl(decodedUrl)).rejects.toMatchObject({
    code: "OSS_CALLBACK_PUBLIC_KEY_URL_REJECTED",
  });
});

it("ignores forged event and ticket fields and associates only exact bucket/key", async () => {
  const response = await postVerifiedCallback({
    bucket: ticket.sourceBucket,
    object: ticket.sourceKey,
    eventId: "victim-event",
    uploadId: "victim-ticket",
  });
  expect(response.status).toBe(200);
  expect(await queuedReconcileTicket()).toBe(ticket.id);
});

it("deduplicates repeated callbacks", async () => {
  await Promise.all(Array.from({ length: 10 }, () => postVerifiedCallback(exactBody)));
  expect(await countReconcileJobs(ticket.id)).toBe(1);
});
~~~

- [ ] **Step 2: Run callback tests and verify missing verifier/route fail**

Run:

~~~bash
pnpm vitest run tests/unit/oss-callback-verifier.test.ts tests/integration/upload-callback.test.ts
~~~

Expected: FAIL because raw-body verification, safe key fetching, and durable hints are absent.

- [ ] **Step 3: Implement a constrained verifier before any body parsing**

~~~ts
export interface OssCallbackRequest {
  method: "POST";
  rawPathWithQuery: string;
  headers: Readonly<Record<string, string | undefined>>;
  rawBody: Uint8Array;
}

export interface VerifiedOssCallback {
  verified: true;
  bucket: string;
  objectKey: string;
  byteSize: number;
  etag: string;
  requestId: string | null;
}

export async function verifyOssCallback(
  request: OssCallbackRequest,
): Promise<VerifiedOssCallback>;
~~~

Reject Content-Length above 64 KiB while streaming and reject a buffered body above the same limit. Base64-decode x-oss-pub-key-url, parse with URL, require https, default port 443, empty username/password, an exact allowlisted host, and a path matching the Alibaba callback key path. Resolve/fetch with redirects disabled, 1500 ms connect and 2500 ms total timeout, a 64 KiB key limit, and a cache keyed by the final allowlisted URL.

Build the Alibaba string-to-sign from URL-decoded resource path plus original query, newline, and exact raw bytes. Verify authorization using the documented RSA/MD5 callback algorithm. Parse form/JSON only after verification and only extract bucket, object, size, etag, and reqId.

- [ ] **Step 4: Persist a fast hint and add scheduled fact reconciliation**

~~~ts
export async function recordVerifiedCallback(input: {
  callback: VerifiedOssCallback;
  receivedAt: Date;
}): Promise<{ accepted: true; ticketId: string | null }>;

export async function leaseUploadReconciliation(input: {
  workerId: string;
  now: Date;
  leaseMs: number;
}): Promise<{ jobId: string; ticketId: string; generation: bigint } | null>;

export async function reconcileDueUploadTickets(input: {
  now: Date;
  limit: number;
}): Promise<number>;
~~~

Lookup is exactly source_bucket plus source_key and rejects any returned row whose stored sourceKey differs byte-for-byte. Under a short transaction, set callback_seen_at and insert/upsert one reconciliation job; return Response.json({ ok: true }) immediately. Do not Head/copy/decode in the callback request.

The worker leases callback jobs with FOR UPDATE SKIP LOCKED. A scheduled pass also queues issued/uploading tickets whose callback is absent but which were created at least one minute ago. Each job calls reconcileTicketObject. Head 404 before acceptUntil reschedules with capped backoff. At or after acceptUntil, perform one final Head: accept only an object whose OSS Last-Modified is no later than acceptUntil, otherwise mark the ticket expired; terminal metadata mismatch becomes rejected. Success uses Task 5 idempotency.

This task also creates the `@team-photo/worker` workspace package for the first time: add its `package.json`, `tsconfig.json`, and `src/index.ts`, wire the reconciliation loop as its initial entry point, and pin the same Node/pnpm/TypeScript toolchain as foundation. Its manifest defines `typecheck`, `lint`, and `build` scripts consumed by the root recursive gates so the worker cannot be silently skipped. Every later task must treat these three files as existing and use `Modify` where needed.

- [ ] **Step 5: Prove callback loss and callback failure cannot lose an upload**

Run:

~~~bash
pnpm vitest run tests/unit/oss-callback-verifier.test.ts tests/integration/upload-callback.test.ts tests/integration/upload-reconciliation.test.ts
pnpm typecheck
~~~

Expected: PASS; redirect/non-HTTPS/private-address keys fail without fetch, handler latency stays below five seconds, duplicate hints remain one row, and an uploaded object with no callback is found by scheduled Head.

- [ ] **Step 6: Commit verified callback reconciliation**

~~~bash
git add packages/oss/src/callback-verifier.ts packages/oss/src/index.ts apps/web/src/server/uploads/upload-reconciliation-service.ts apps/web/src/app/api/oss/callback apps/worker/package.json apps/worker/tsconfig.json apps/worker/src/upload-reconciler.ts apps/worker/src/index.ts packages/db/src/repositories/uploads.pg.ts packages/db/src/index.ts pnpm-lock.yaml tests
git commit -m "feat: reconcile verified oss upload callbacks"
~~~

## Task 7: Build the Credential-Free Standard-Image Decoder Sandbox

**Files:**
- Modify: package.json
- Modify: pnpm-lock.yaml
- Modify: packages/contracts/src/media.ts
- Create: apps/decoder-sandbox/package.json
- Create: apps/decoder-sandbox/tsconfig.json
- Create: apps/decoder-sandbox/Dockerfile
- Create: apps/decoder-sandbox/src/main.ts
- Create: apps/decoder-sandbox/src/probe.ts
- Create: apps/decoder-sandbox/src/derive.ts
- Create: apps/decoder-sandbox/src/metadata-audit.ts
- Create: apps/worker/src/media/decoder-runner.ts
- Create: infra/decoder/seccomp.json
- Create: tests/fixtures/media/standard/good.jpg
- Create: tests/fixtures/media/standard/good.png
- Create: tests/fixtures/media/standard/good.webp
- Create: tests/fixtures/media/standard/gps-orientation.jpg
- Create: tests/fixtures/media/standard/truncated.jpg
- Create: tests/fixtures/media/standard/pixel-bomb.png
- Test: tests/integration/decoder-standard.test.ts
- Test: tests/security/decoder-isolation.test.ts

**Interfaces:**
- Consumes: ExactObjectVersion and fixed derivative requirements.
- Produces: DecodeJobManifestV1, DecodeResultV1, DERIVATIVE_SPEC_V1, runDecoderSandbox(), and image capability metadata extended later by raw-operations. `apps/decoder-sandbox/package.json` defines `typecheck`, `lint`, and `build` scripts so root recursive verification cannot silently skip the sandbox.

- [ ] **Step 1: Write failing format, derivative, metadata, and isolation tests**

~~~ts
it.each([
  ["good.jpg", "jpeg"],
  ["good.png", "png"],
  ["good.webp", "webp"],
])("decodes %s by magic and writes all fixed variants", async (fixture, format) => {
  const result = await runFixture(fixture);
  if (result.status !== "ok") throw new Error(`expected ok, got ${result.status}`);
  expect(result).toMatchObject({ detectedFormat: format, processingSource: "full_decode" });
  expect(result.outputs.map((output) => output.kind)).toEqual([
    "thumb", "display", "download",
  ]);
  expect(await inspectOutputs(result)).toMatchObject({
    colorspace: "srgb",
    metadataKeys: [],
    upscaled: false,
  });
});

it("applies orientation and removes GPS/serial metadata", async () => {
  const result = await runFixture("gps-orientation.jpg");
  if (result.status !== "ok") throw new Error(`expected ok, got ${result.status}`);
  expect(result.width).toBe(1200);
  expect(result.height).toBe(1800);
  expect(await exifKeys(result.outputs)).not.toEqual(
    expect.arrayContaining(["GPSLatitude", "GPSLongitude", "SerialNumber"]),
  );
});

it.each([
  ["truncated.jpg", "failed"],
  ["pixel-bomb.png", "quarantined"],
])("contains %s as %s", async (fixture, status) => {
  await expect(runFixture(fixture)).resolves.toMatchObject({ status });
  expect(workerProcessAlive()).toBe(true);
});

it("has no network, root, writable root, or inherited cloud secret", async () => {
  const probe = await runIsolationProbe({ inheritedSecret: "must-not-cross" });
  expect(probe).toMatchObject({
    uid: 65532,
    networkReachable: false,
    rootWritable: false,
    hasCloudSecret: false,
    openFileLimit: 256,
  });
});
~~~

- [ ] **Step 2: Run decoder tests and verify image/runtime files are absent**

Run:

~~~bash
pnpm vitest run tests/integration/decoder-standard.test.ts
DECODER_ISOLATION=1 pnpm test:security -- tests/security/decoder-isolation.test.ts
~~~

Expected: FAIL because the decoder image, manifest, and runner do not exist.

- [ ] **Step 3: Define the exact manifest/result boundary**

~~~ts
export const DERIVATIVE_SPEC_V1 = [
  { kind: "thumb", format: "webp", longestEdge: 480, quality: 75, watermark: false },
  { kind: "display", format: "webp", longestEdge: 2400, quality: 82, watermark: true },
  { kind: "download", format: "jpeg", longestEdge: 6000, quality: 92, progressive: true, chroma: "4:2:0", watermark: true },
] as const;

export interface DecodeJobManifestV1 {
  schemaVersion: 1;
  jobId: string;
  attempt: number;
  inputPath: string;
  outputDir: string;
  sourceBytes: number;
  declaredName: string;
  watermark?: { inputPath: string; opacity: number; gravity: "southeast" };
  limits: {
    cpu: 2;
    memoryBytes: 2147483648;
    scratchBytes: number;
    fileDescriptors: 256;
    wallMs: 60000;
    maxPixels: 200000000;
  };
  derivatives: typeof DERIVATIVE_SPEC_V1;
}

export type DecodeResultV1 =
  | { schemaVersion: 1; status: "ok"; detectedFormat: "jpeg" | "png" | "webp"; processingSource: "full_decode"; width: number; height: number; outputs: readonly DecoderOutput[] }
  | { schemaVersion: 1; status: "failed" | "unsupported" | "quarantined"; errorCode: string; safeSummary: string };
~~~

Manifest paths must be absolute paths under mounted /input and /output. Runtime validation rejects URLs, .. traversal, extra fields, credentials, bucket names, or database identifiers. Result validation rejects missing/duplicate variants and paths outside /output.

- [ ] **Step 4: Build the pinned image and enforce the OCI boundary**

Pin the base image by digest and libvips/Sharp versions; record build sources/checksums as labels. Before verification, add root `decoder:build` and `decoder:inspect` scripts and their lockfile changes in this task. Run as UID/GID 65532, expose no shell-facing service, and use a read-only root. Decoder-runner creates a per-attempt directory with one read-only input mount and one empty writable output mount, passes an explicit allowlist environment, network none, cap-drop ALL, no-new-privileges, pids limit, seccomp, CPU/memory/fd/wall/scratch limits, and kills the container group on timeout.

~~~ts
export async function runDecoderSandbox(
  manifest: DecodeJobManifestV1,
  signal: AbortSignal,
): Promise<DecodeResultV1>;
~~~

- [ ] **Step 5: Implement magic/decode validation and fixed derivatives**

Probe magic bytes, then require a successful libvips decode matching JPEG/PNG/WebP; never trust extension or MIME. Reject dimensions before full raster allocation when possible and re-check decoded width times height no greater than 200,000,000. Use autorotate and ICC conversion to sRGB. Generate each derivative without enlargement. Apply the local watermark only where the spec says true. Strip all metadata, close every handle, fsync outputs, and write one bounded JSON result.

- [ ] **Step 6: Build and run the release isolation gates**

Run:

~~~bash
pnpm decoder:build
pnpm vitest run tests/integration/decoder-standard.test.ts
DECODER_ISOLATION=1 pnpm test:security -- tests/security/decoder-isolation.test.ts
pnpm decoder:inspect
~~~

Expected: PASS; all three good fixtures produce fixed variants, malicious fixtures affect one job only, the image digest and libvips version are reported, and isolation checks prove no network/secret/root write.

- [ ] **Step 7: Commit the base sandbox**

~~~bash
git add package.json pnpm-lock.yaml packages/contracts/src/media.ts apps/decoder-sandbox apps/worker/src/media/decoder-runner.ts infra/decoder/seccomp.json tests/fixtures/media/standard tests/integration/decoder-standard.test.ts tests/security/decoder-isolation.test.ts
git commit -m "feat: sandbox standard image decoding"
~~~

## Task 8: Lease Jobs, Publish Attempt Variants, and Commit with Fencing

**Files:**
- Create: apps/worker/src/media/lease-repository.ts
- Create: apps/worker/src/media/orchestrator.ts
- Create: apps/worker/src/media/result-validator.ts
- Create: apps/worker/src/media/variant-publisher.ts
- Modify: packages/db/src/repositories/media-attempts.pg.ts
- Modify: apps/worker/src/index.ts
- Modify: packages/db/src/repositories/media-jobs.pg.ts
- Create: packages/db/src/repositories/event-change-writer.ts
- Modify: packages/db/src/index.ts
- Test: tests/unit/media-result-validator.test.ts
- Test: tests/integration/media-worker.test.ts

**Interfaces:**
- Consumes: Task 5 frozen exact version, Task 7 sandbox, storage runtime, DbTransaction, media_jobs/photos/photo_variants/event_change_log, and the Task 1 attempt-object ledger.
- Produces: leaseMediaJob(), heartbeatMediaLease(), reserveMediaAttemptObject(), markMediaAttemptObjectStored(), recordMediaJobFailure(), appendEventChange(), and commitPublishedAttempt().

- [ ] **Step 1: Write failing lease, stale-generation, partial-output, and event atomicity tests**

~~~ts
it("leases once with SKIP LOCKED and increments generation", async () => {
  const [a, b] = await Promise.all([
    leaseMediaJob({ workerId: "a", now, leaseMs: 30_000 }),
    leaseMediaJob({ workerId: "b", now, leaseMs: 30_000 }),
  ]);
  expect([a, b].filter(Boolean)).toHaveLength(1);
  expect((a ?? b)?.generation).toBe(1n);
});

it("rejects a stale worker after a lease is recovered", async () => {
  const stale = await leaseMediaJob({ workerId: "a", now, leaseMs: 1_000 });
  const winner = await leaseMediaJob({ workerId: "b", now: plusSeconds(now, 2), leaseMs: 30_000 });
  await expect(commitFixture(stale!)).rejects.toMatchObject({ code: "STALE_MEDIA_LEASE" });
  await expect(commitFixture(winner!)).resolves.toMatchObject({ photo: { status: "published" } });
});

it("does not publish when one required variant is absent", async () => {
  const decoded = decodeResultWithout("download");
  await expect(orchestrateWithResult(decoded)).rejects.toMatchObject({
    code: "INVALID_DECODER_RESULT",
  });
  expect((await loadPhoto(photoId)).status).toBe("processing");
  expect(await countEventChanges(photoId)).toBe(0);
});

it("publishes photo, winning variants, job, and change atomically", async () => {
  const result = await orchestrateGoodJob();
  expect(result.photo.status).toBe("published");
  expect(await activeVariantKinds(result.photo.id)).toEqual(["display", "download", "thumb"]);
  expect((await loadJob(jobId)).status).toBe("succeeded");
  expect(await loadChanges(result.photo.id)).toEqual(["photo.published"]);
});
~~~

- [ ] **Step 2: Run worker tests and verify repositories/orchestrator fail**

Run:

~~~bash
pnpm vitest run tests/unit/media-result-validator.test.ts tests/integration/media-worker.test.ts
~~~

Expected: FAIL because leases, validation, publishing, and change writer do not exist.

- [ ] **Step 3: Implement exact lease and event-change interfaces**

~~~ts
export async function leaseMediaJob(input: {
  workerId: string;
  now: Date;
  leaseMs: number;
}): Promise<MediaJobLease | null>;

export async function heartbeatMediaLease(input: {
  jobId: string;
  generation: bigint;
  workerId: string;
  now: Date;
  extendMs: number;
}): Promise<boolean>;

export async function appendEventChange(
  tx: DbTransaction,
  input: {
    eventId: string;
    type: "photo.published" | "photo.hidden" | "photo.restored" | "photo.trashed";
    photoId: string;
  },
): Promise<{ sequence: bigint }>;
~~~

Lease runnable queued/retry_wait rows ordered by availableAt/id with FOR UPDATE SKIP LOCKED. Increment generation and attempt, set running, and attach the decoder image digest. Event changes upsert/lock the per-event counter, increment exactly once, and insert eventId/sequence/type/photoId with unique(eventId, sequence).

- [ ] **Step 4: Orchestrate one frozen input and upload attempt-specific outputs**

Download only frozen bucket/key/versionId into a fresh local input directory; compare byte size and CRC64 before decode. Download a configured watermark as a separate local input without passing storage credentials to the sandbox. Validate result file type, dimensions, byte count, metadata absence, and exact allowed paths.

Use attempt Keys:

~~~text
publish/{shard}/{eventId}/{photoId}/attempt-{generation}-{attempt}/thumb.webp
publish/{shard}/{eventId}/{photoId}/attempt-{generation}-{attempt}/display.webp
publish/{shard}/{eventId}/{photoId}/attempt-{generation}-{attempt}/download.jpg
~~~

Before each OSS Put, call `reserveMediaAttemptObject()` to persist the exact attempt Key and lease generation. Head every uploaded variant and call `markMediaAttemptObjectStored()` with exact versionId/CRC64/ETag. Disable blind SDK Put retries; after an ambiguous transport failure Head the one reserved Key and record or mark it cleanup-pending. A partial attempt is never referenced, and even a crash before publication leaves a precise ledger row for orphan reconciliation. The later raw plan extends this same ledger with deletion-generation fencing.

- [ ] **Step 5: Implement the exact fenced publish CAS and retry mapping**

~~~ts
export async function commitPublishedAttempt(
  tx: DbTransaction,
  input: {
    jobId: string;
    photoId: string;
    generation: bigint;
    attempt: number;
    sourceWidth: number;
    sourceHeight: number;
    processingSource: "full_decode";
    variants: readonly PublishedVariantInput[];
    publishedAt: Date;
  },
): Promise<{ photo: PublishedPhoto; sequence: bigint }>;

export async function recordMediaJobFailure(input: {
  jobId: string;
  generation: bigint;
  error: MediaFailure;
  now: Date;
}): Promise<"retry_wait" | "dead">;
~~~

commitPublishedAttempt locks the event row first, then the current media job/photo. Require job status running and exact generation/attempt. Validate exactly one thumb/display/download. Insert variant rows, set photo dimensions/processingSource/decoder digest/activeGeneration/status published/publishedAt, set job succeeded, call appendEventChange with photo.published, and return the row plus sequence in one transaction.

Transient OSS/container-start failures use retry_wait with 30 seconds, 2 minutes, 10 minutes, then 30 minutes. A fifth failed attempt becomes dead and photo failed. Deterministic unsupported magic maps photo unsupported/dead; pixel/resource policy maps quarantined/dead; decoder corrupt input maps failed/dead. All summaries are bounded and credential-free.

- [ ] **Step 6: Verify fencing, retries, variants, and publication end to end**

Run:

~~~bash
pnpm vitest run tests/unit/media-result-validator.test.ts tests/integration/media-worker.test.ts
pnpm test:integration
pnpm typecheck
~~~

Expected: PASS; expired generations cannot mutate state, partial variants do not publish, fifth transient failure dead-letters safely, and one commit creates one monotonically sequenced photo.published change.

- [ ] **Step 7: Commit worker publication**

~~~bash
git add apps/worker/src/media apps/worker/src/index.ts packages/db/src/repositories/media-jobs.pg.ts packages/db/src/repositories/media-attempts.pg.ts packages/db/src/repositories/event-change-writer.ts packages/db/src/index.ts tests/unit/media-result-validator.test.ts tests/integration/media-worker.test.ts
git commit -m "feat: publish processed photos with fenced jobs"
~~~

## Task 9: Expose Session Results, Admin Photo Controls, and Archive Blockers

**Files:**
- Create: apps/web/src/server/photos/photo-admin-service.ts
- Modify: apps/web/src/app/api/upload-batches/[batchId]/route.ts
- Create: apps/web/src/app/api/admin/events/[eventId]/photos/route.ts
- Create: apps/web/src/app/api/admin/events/[eventId]/photos/hide/route.ts
- Create: apps/web/src/app/api/admin/events/[eventId]/photos/restore/route.ts
- Create: apps/web/src/app/api/admin/photos/[photoId]/retry/route.ts
- Create: apps/web/src/app/api/admin/photos/[photoId]/original-download/route.ts
- Create: apps/web/src/app/api/admin/media-capabilities/route.ts
- Create: packages/oss/src/admin-download.ts
- Modify: packages/oss/src/index.ts
- Create: packages/db/src/repositories/archive-blockers.pg.ts
- Modify: packages/db/src/repositories/uploads.pg.ts
- Modify: packages/db/src/index.ts
- Modify: apps/web/src/server/composition.ts
- Test: tests/integration/photo-admin.test.ts
- Test: tests/integration/archive-blockers.test.ts
- Modify: apps/web/tests/e2e/anonymous-standard-upload.spec.ts

**Interfaces:**
- Consumes: foundation admin roles/audit plus its `ArchiveBlockers` and `EventArchiveBlockerReader` interfaces, Task 8 appendEventChange, frozen originals, and media jobs.
- Produces: current-session result DTOs, listAdminPhotos(), hidePhotos(), restorePhotos(), retryPhotoProcessing(), createOriginalDownload(), getMediaCapabilities(), and the PostgreSQL implementation of the existing foundation `EventArchiveBlockerReader`; it does not introduce another blocker DTO.

- [ ] **Step 1: Write failing privacy, admin, audit, change, retry, and archive tests**

~~~ts
it("returns current-session batch results without credentials", async () => {
  const response = await getBatch({ session: ownerSession, batchId });
  expect(response.files[0]).toMatchObject({
    uploadPublicId: expect.any(String),
    uploadStatus: "uploaded",
    photoStatus: "published",
    displayNumber: expect.any(Number),
  });
  expect(JSON.stringify(response)).not.toMatch(/accessKey|securityToken|objectKey|versionId/i);
  await expect(getBatch({ session: otherSession, batchId })).rejects.toMatchObject({ code: "NOT_FOUND" });
});

it("filters failures and exposes only a bounded safe summary", async () => {
  const page = await listAdminPhotos({ actor: admin, eventId, status: "failed", limit: 50 });
  expect(page.items).toHaveLength(1);
  expect(page.items[0].errorSummary.length).toBeLessThanOrEqual(500);
  expect(JSON.stringify(page)).not.toContain("OSS_ACCESS_KEY");
});

it("audits a 120-second exact frozen-original download", async () => {
  const result = await createOriginalDownload({ actor: admin, photoId, now });
  expect(result.expiresAt.getTime() - now.getTime()).toBe(120_000);
  expect(fakeSigner.lastInput).toMatchObject({
    key: photo.frozenKey,
    versionId: photo.frozenVersionId,
  });
  expect(await lastAuditAction()).toBe("photo.original_download_requested");
});

it("bulk hides and restores with one change per changed photo", async () => {
  await hidePhotos({ actor: admin, eventId, photoIds: [p1, p2], now });
  await restorePhotos({ actor: admin, eventId, photoIds: [p1, p2], now });
  expect(await loadChanges(eventId)).toEqual([
    "photo.hidden", "photo.hidden", "photo.restored", "photo.restored",
  ]);
});

it("blocks archive for every exact non-terminal state", async () => {
  await expectBlockers({ ticket: "issued" }, { nonTerminalUploadTickets: 1, processingPhotos: 0, activeMediaJobs: 0 });
  await expectBlockers({ ticket: "uploading" }, { nonTerminalUploadTickets: 1, processingPhotos: 0, activeMediaJobs: 0 });
  await expectBlockers({ photo: "processing" }, { nonTerminalUploadTickets: 0, processingPhotos: 1, activeMediaJobs: 0 });
  for (const status of ["queued", "running", "retry_wait"] as const) {
    await expectBlockers({ job: status }, { nonTerminalUploadTickets: 0, processingPhotos: 0, activeMediaJobs: 1 });
  }
});
~~~

- [ ] **Step 2: Run focused admin/archive/E2E tests and verify failures**

Run:

~~~bash
pnpm vitest run tests/integration/photo-admin.test.ts tests/integration/archive-blockers.test.ts
pnpm playwright test apps/web/tests/e2e/anonymous-standard-upload.spec.ts
~~~

Expected: FAIL because projections, admin services, and archive adapter are absent.

- [ ] **Step 3: Implement session-scoped result and admin query contracts**

~~~ts
export interface UploadBatchResultDto {
  batchId: string;
  files: readonly {
    clientFileId: string;
    originalName: string;
    uploadPublicId: string;
    uploadStatus: UploadTicketStatus;
    photoId: string | null;
    photoStatus: PhotoStatus | null;
    displayNumber: number | null;
    errorCode: string | null;
    errorSummary: string | null;
  }[];
}

export interface AdminPhotoFilter {
  eventId: string;
  status?: PhotoStatus;
  query?: string;
  cursor?: string;
  limit: number;
}

export async function listAdminPhotos(input: {
  actor: AdminPrincipal;
} & AdminPhotoFilter): Promise<AdminPhotoPage>;
~~~

Batch lookup joins by batch.sessionId equal to the authenticated upload session and maps missing/foreign to identical 404. It never selects credentials, callback parameters, source/frozen Keys, version IDs, raw worker errors, or another session's rows.

Admin list may show the normalized/sanitized original filename, display number, status, timing, decoder image digest, supported-format set, and bounded error summary. It never returns long-term or temporary credentials.

- [ ] **Step 4: Implement visibility changes, retry, original signing, and capabilities**

~~~ts
export async function hidePhotos(input: {
  actor: AdminPrincipal;
  eventId: string;
  photoIds: readonly string[];
  now: Date;
}): Promise<{ changed: number }>;

export async function restorePhotos(input: {
  actor: AdminPrincipal;
  eventId: string;
  photoIds: readonly string[];
  now: Date;
}): Promise<{ changed: number }>;

export async function retryPhotoProcessing(input: {
  actor: AdminPrincipal;
  photoId: string;
  confirmedQuarantine: boolean;
  now: Date;
}): Promise<{ jobId: string; status: "queued" }>;

export async function createOriginalDownload(input: {
  actor: AdminPrincipal;
  photoId: string;
  now: Date;
}): Promise<{ url: string; expiresAt: Date }>;

export function presignAdminOriginal(input: {
  storageConfigVersionId: string;
  object: ExactObjectVersion;
  expiresInSeconds: 120;
  responseContentDisposition: string;
}): Promise<{ url: string; expiresAt: Date }>;

export function getMediaCapabilities(): {
  decoderImageDigest: string;
  formats: readonly ["jpeg", "png", "webp"];
  derivativeSpecVersion: 1;
};
~~~

For every mutation lock event first and reject archived events. Hide only published; restore only hidden. Sort/lock photo IDs to avoid deadlocks, update statuses, append one corresponding event change per changed photo, and audit the batch in the same transaction. No-op repeats create no duplicate change.

Retry allows failed/unsupported/quarantined, increments no generation itself, resets photo to processing, and inserts or resets one process job to queued after locking event. A quarantined photo additionally requires confirmedQuarantine true from an explicit administrator confirmation; the route rejects a missing confirmation. Original download calls the server-only admin-download OSS adapter to sign the exact frozen Bucket/Key/versionId for 120 seconds only after admin authorization and writes an audit row before returning. Sanitize the response filename and never log the returned query string. The later public-gallery signer remains a separate visibility-aware interface.

- [ ] **Step 5: Implement the foundation archive blocker adapter with shared lock order**

~~~ts
export class PgEventArchiveBlockerReader implements EventArchiveBlockerReader {
  get(eventId: string, tx: DbTransaction): Promise<ArchiveBlockers>;
}
~~~

Import `ArchiveBlockers` and `EventArchiveBlockerReader` from the foundation-owned package; do not redeclare either shape. The adapter assumes foundation already locked the event row. Populate `nonTerminalUploadTickets` from tickets in issued/uploading, `processingPhotos` from photos in processing, and `activeMediaJobs` from jobs in queued/running/retry_wait. Use one statement or a stable snapshot in tx. Add a concurrency test where archive holds the event lock while ticket creation waits, sees archived after lock release, and creates no blocker.

Replace `MissingArchiveBlockerReader` in the production composition root with `PgEventArchiveBlockerReader`; keep the missing adapter only in foundation-only tests. Add a composition test proving an ended event with zero blockers can archive and that production startup never retains the fail-closed placeholder after migration 0005.

- [ ] **Step 6: Run the complete standard-image acceptance loop**

Run:

~~~bash
pnpm db:migrate:test
pnpm vitest run tests/integration/photo-admin.test.ts tests/integration/archive-blockers.test.ts
pnpm test
pnpm typecheck
pnpm lint
pnpm playwright test apps/web/tests/e2e/anonymous-standard-upload.spec.ts
DECODER_ISOLATION=1 pnpm test:security -- tests/security/decoder-isolation.test.ts
~~~

Expected: PASS. The E2E flow creates separate view/upload QR values, exchanges and clears the fragment, uploads one JPEG/PNG/WebP below 20,000,000 bytes, freezes an exact version, publishes all variants, displays current-session results, hides/restores the photo, retries a controlled failure, audits original download, and rejects archive while any required blocker exists.

- [ ] **Step 7: Commit admin results and lifecycle integration**

~~~bash
git add apps/web/src/server/composition.ts apps/web/src/server/photos apps/web/src/app/api/upload-batches apps/web/src/app/api/admin packages/oss/src/admin-download.ts packages/oss/src/index.ts packages/db/src/repositories/archive-blockers.pg.ts packages/db/src/repositories/uploads.pg.ts packages/db/src/index.ts tests/integration apps/web/tests/e2e/anonymous-standard-upload.spec.ts
git commit -m "feat: manage uploaded photos and archive blockers"
~~~

## Plan Completion Gate

- [ ] Run every non-cloud automated check from a clean test database.

~~~bash
pnpm db:reset:test
pnpm db:migrate:test
pnpm test
pnpm test:integration
pnpm typecheck
pnpm lint
pnpm playwright test apps/web/tests/e2e/anonymous-standard-upload.spec.ts
DECODER_ISOLATION=1 pnpm test:security -- tests/security/decoder-isolation.test.ts
~~~

- [ ] Run the isolated real-OSS acceptance suite against private versioned incoming and publish Buckets.

~~~bash
OSS_UPLOAD_ACCEPTANCE=1 pnpm vitest run tests/integration/upload-ticket.test.ts tests/integration/upload-complete.test.ts tests/integration/upload-callback.test.ts
~~~

- [ ] Inspect the real-OSS policy report and require PASS for exact-Key Put, other-Key denial, List/Get/Delete denial, 900-second STS, current-version overwrite race, exact-version copy, callback verification, and short original signing.

- [ ] Confirm the later raw-operations plan treats these files as Modify rather than Create: packages/contracts/src/media.ts, packages/contracts/src/uploads.ts, packages/db/src/schema/media.ts, packages/db/src/repositories/media-jobs.pg.ts, apps/decoder-sandbox, apps/worker/src/media, and apps/worker/src/index.ts.

- [ ] Confirm no implementation in this plan added POST /api/uploads/{uploadId}/multipart, browser multipartUpload, IndexedDB checkpoints, HEIC/TIFF/RAW decoding, emergency cancel, trash, permanent deletion, or OSS lifecycle cleanup.
