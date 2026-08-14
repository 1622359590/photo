# Team Photo Live Foundation Implementation Plan

> Superseded for MVP execution by `2026-08-14-team-photo-album-mvp.md`; retained as a future hardening reference.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the pnpm monorepo foundation, PostgreSQL persistence, administrator authentication and authorization, versioned OSS control-plane configuration, immutable event templates/assets, lifecycle enforcement, and public-view counting required by later upload, media, and gallery plans.

**Architecture:** Use a TypeScript monorepo with a thin Next.js 16.3 web adapter and focused `@team-photo/*` packages. Domain services own authorization, transactions, state machines, and audit writes; Drizzle/`pg` repositories, Alibaba OSS adapters, and Next.js route handlers depend on those contracts instead of embedding policy in UI or routes. Events pin immutable template and storage-location versions, while mutable credentials use revision rows encrypted with deployment keyring material.

**Tech Stack:** pnpm 10.15.1 workspace, Node.js `>=22.12.0 <23`, Next.js 16.3, React 19.2, TypeScript 5.9, PostgreSQL 17, `pg`, Drizzle ORM/Drizzle Kit, Zod, Argon2id, Alibaba Cloud OSS/RAM SDKs, Vitest 3.2.4, Testcontainers, Testing Library, and Playwright 1.55.0.

## Global Constraints

- This plan implements only project/database foundation, administrator access, activity lifecycle/content/style/assets/templates, OSS control-plane configuration, audit, health checks, and 30-minute public-view deduplication. Upload sessions/tickets, QR rotation, photos/media jobs, public gallery rendering, and decoder execution belong to later plans.
- The foundation initially creates `@team-photo/web`, `@team-photo/contracts`, `@team-photo/db`, `@team-photo/oss`, and `@team-photo/testkit`. Later plans add only the canonical workspace packages `@team-photo/worker`, `@team-photo/decoder-sandbox`, and `@team-photo/observability`; database migrations live in `packages/db/migrations/`.
- Use Next.js 16.3, React 19.2, TypeScript 5.9, Node.js `>=22.12.0 <23`, pnpm 10.15.1, PostgreSQL 17, `pg` with Drizzle, Vitest 3.2.4, and Playwright 1.55.0.
- All server-only modules begin with `import "server-only"`; client components may import types and browser-safe schemas from `@team-photo/contracts` only.
- API route handlers and React components never query Drizzle directly. They call service functions whose repositories and external adapters are explicit dependencies.
- Administrator passwords use Argon2id. Session cookies are `HttpOnly`, `Secure`, `SameSite=Lax`; sensitive mutations enforce a session-bound CSRF token plus same-origin validation.
- Only the owner may manage administrators, default templates, OSS configuration, restore archived events, or permanently delete photos; regular administrators may manage every non-archived event.
- Long-term OSS secrets never enter browser state, logs, audit summaries, or response DTOs. AccessKey secrets use AES-256-GCM with a random 96-bit nonce, `(configId, locationVersion, credentialRevision)` AAD, and a stored `key_id`.
- The credential keyring supports current-key writes and current/previous-key reads. Instance-role mode stores no long-term secret in PostgreSQL.
- Storage location changes create immutable versions. Credential rotation creates a revision under the same location version. Existing events retain their referenced location version.
- A storage version can become the default only after its current credential revision passes all required checks: both buckets exist and match Region, both enable versioning, a write/read/delete probe succeeds, STS works, exact CORS matches, optional CNAME is readable, and incoming has `AbortIncompleteMultipartUpload` after one day.
- `AbortIncompleteMultipartUpload` is only a one-day safety net for orphaned multipart uploads; it must not be represented as object-version expiration or deletion lifecycle policy.
- The sole V1 template is `depth-gallery-v1`. Each event stores a template version and independent snapshot; later edits to defaults never mutate existing events.
- Event feature names are exactly `searchEnabled`, `autoplayEnabled`, `shareEnabled`, and `publicDownloadEnabled`; all default to `true`. Presentation uses `slideshowIntervalSeconds` (`2 | 5 | 10 | 15`, default `5`) and `transitionIntensity` (`standard | reduced`, default `standard`).
- Style copying deep-copies desktop cover, optional mobile cover, logo, and watermark into target-owned immutable object keys. It does not copy photos, event identity/content, views, tokens, or QR codes.
- Legal transitions are `draft → live → ended → archived`, `ended → live`, and owner-only `archived → ended`. Archived events are read-only and remain publicly accessible as static archives.
- Archiving requires zero non-terminal upload tickets, zero processing photos, and zero queued/running/retry-wait media jobs. Archive and future blocker creation serialize by locking the same event row in their transaction.
- The foundation defines the archive-blocker port; the upload/media plan supplies the PostgreSQL implementation after migration `0005_upload_pipeline.sql` exists. Production composition must fail closed if that implementation is absent.
- Public views are approximate: a visitor digest can increase one event's counter at most once per rolling 30-minute window.
- All user-visible failures contain a stable code and actionable message; stack traces, credentials, signed URLs, and internal OSS payloads never reach browser responses.
- `/api/health/live` proves only that the web process responds. `/api/health/ready` checks PostgreSQL and migration compatibility and returns a redacted `503` on failure.
- Vitest projects are disjoint: `unit` owns unit paths, `integration` owns integration paths, and `security` owns `tests/security/**` plus package-local security paths. Later plans run security suites through the root interface, for example `pnpm test:security -- tests/security/decoder-isolation.test.ts`; perf belongs to its dedicated runner and Playwright exclusively owns `apps/web/tests/e2e/**`.
- Use test-driven development. Each task begins with a focused failing test, implements only enough to pass, runs the task suite plus typecheck/lint, and proposes a narrowly scoped commit.

The task-local `Files` blocks below are the authoritative file map. The deployment plan owns Docker Compose, Nginx, TLS, worker/sandbox containers, backups, and production monitoring; the upload/media plan owns migration `0005_upload_pipeline.sql` and the tables that implement archive blocker counts.

---

### Task 1: Bootstrap the pnpm Workspace and Verification Harness

**Files:**
- Modify: `.gitignore`
- Create: `package.json`
- Create: `pnpm-lock.yaml`
- Create: `pnpm-workspace.yaml`
- Create: `tsconfig.base.json`
- Create: `eslint.config.mjs`
- Create: `vitest.config.ts`
- Create: `playwright.config.ts`
- Create: `.env.example`
- Create: `apps/web/package.json`
- Create: `apps/web/AGENTS.md` (generated by Next.js 16)
- Create: `apps/web/CLAUDE.md` (generated by Next.js 16)
- Create: `apps/web/next.config.ts`
- Create: `apps/web/tsconfig.json`
- Create: `apps/web/src/app/layout.tsx`
- Create: `apps/web/src/app/page.tsx`
- Create: `apps/web/src/app/api/health/live/route.ts`
- Create: `apps/web/tests/e2e/smoke.spec.ts`
- Create: `tests/unit/workspace-discovery.test.ts`
- Create: `tests/integration/workspace-discovery.test.ts`
- Create: `tests/security/workspace-discovery.test.ts`
- Create: `packages/contracts/package.json`
- Create: `packages/contracts/tsconfig.json`
- Create: `packages/contracts/src/index.ts`
- Create: `packages/db/package.json`
- Create: `packages/db/tsconfig.json`
- Create: `packages/db/src/index.ts`
- Create: `packages/oss/package.json`
- Create: `packages/oss/tsconfig.json`
- Create: `packages/oss/src/index.ts`
- Create: `packages/testkit/package.json`
- Create: `packages/testkit/tsconfig.json`
- Create: `packages/testkit/src/index.ts`

**Interfaces:**
- Consumes: No application interfaces; this is the repository bootstrap.
- Produces: workspace package names `@team-photo/web`, `@team-photo/contracts`, `@team-photo/db`, `@team-photo/oss`, `@team-photo/testkit`; non-overlapping Vitest projects and root commands `pnpm test`, `pnpm test:integration`, `pnpm test:security`, `pnpm test:e2e`, `pnpm typecheck`, `pnpm lint`, and `pnpm build`; `GET /api/health/live` returning `{ "status": "ok" }` without touching PostgreSQL or OSS. Every downstream security suite uses the root interface `pnpm test:security -- tests/security/decoder-isolation.test.ts` (with its own concrete path list); invoking a security path without selecting the named `security` project is unsupported.

- [ ] **Step 1: Declare the toolchain and workspace before installing dependencies**

Create the root manifest with exact engines and scripts:

```json
{"name":"team-photo-live","private":true,"packageManager":"pnpm@10.15.1","pnpm":{"onlyBuiltDependencies":["esbuild"]},"engines":{"node":">=22.12.0 <23"},"scripts":{"build":"pnpm -r build","dev":"pnpm --filter @team-photo/web dev","lint":"pnpm -r lint","typecheck":"pnpm -r typecheck","test":"vitest run --project unit","test:integration":"vitest run --project integration","test:security":"vitest run --project security","test:e2e":"playwright test"},"devDependencies":{"@playwright/test":"1.55.0","@testing-library/dom":"10.4.1","@testing-library/react":"16.3.2","@types/node":"22.17.2","@types/react":"19.2.18","@types/react-dom":"19.2.4","eslint":"9.33.0","jsdom":"30.0.1","react":"19.2.0","react-dom":"19.2.0","typescript":"5.9.2","vitest":"3.2.4"}}
```

Use this workspace definition:

```yaml
packages:
  - apps/*
  - packages/*
```

`apps/web/package.json` must be named `@team-photo/web`. Its runtime dependencies are exactly pinned `next@16.3.0`, `react@19.2.0`, `react-dom@19.2.0`, `server-only@0.0.1`, and `zod@4.4.3`; its development dependencies include exact `@types/react@19.2.18` and `@types/react-dom@19.2.4`. `packages/contracts/package.json` owns exact `zod@4.4.3`; `packages/db/package.json` and `packages/oss/package.json` each own exact `server-only@0.0.1`. The root owns Vitest, Playwright, jsdom, and Testing Library so repository-root tests resolve their runner/environment consistently. Each shared package must use its exact `@team-photo/*` name, `type: module`, explicit `exports`, and its own `tsconfig.json`, `typecheck`, and `lint` script. A shared-package config extends `../../tsconfig.base.json` and includes only that package's `src/**/*.ts` and `tests/**/*.ts`; it must not typecheck the entire repository through the root base config. All external versions use exact manifest strings with no `^` or `~`; workspace-internal dependencies use `workspace:*`. Whenever a later task first imports a third-party or workspace package, that task must list and commit the corresponding `package.json` plus `pnpm-lock.yaml`; undeclared cross-package imports are forbidden.

The first `next dev`/`next build` run generates `apps/web/AGENTS.md` and `apps/web/CLAUDE.md`; commit both and follow the bundled Next.js documentation requirement they establish. Next.js also generates `next-env.d.ts`, but its bundled TypeScript guide requires that implementation-detail file to remain ignored and never be edited or committed.

pnpm's build-script policy starts with the minimal root allowlist `onlyBuiltDependencies: ["esbuild"]`, because Vitest/Vite own that pinned build dependency. Later tasks extend the explicit allowlist only when a newly declared native dependency requires an install script; interactive blanket approval is forbidden.

Define `vitest.config.ts` with three non-overlapping named projects through the non-deprecated `test.projects` field. The broad OSS unit pattern is deliberately narrowed by exclusions so a future categorized OSS integration/security test cannot leak into `unit`:

```ts
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, defineProject } from "vitest/config";

const neverVitest = ["tests/perf/**", "apps/web/tests/e2e/**"];
const workspaceRoot = path.dirname(fileURLToPath(import.meta.url));
const sharedResolve = {
  alias: { "@": path.resolve(workspaceRoot, "apps/web/src") },
};

export default defineConfig({
  test: {
    projects: [
      defineProject({
    resolve: sharedResolve,
    test: {
      name: "unit",
      include: [
        "tests/unit/**/*.test.ts",
        "packages/*/tests/unit/**/*.test.ts",
        "packages/oss/tests/**/*.test.ts",
      ],
      exclude: [
        ...neverVitest,
        "tests/integration/**",
        "tests/security/**",
        "packages/*/tests/integration/**",
        "packages/*/tests/security/**",
      ],
    },
      }),
      defineProject({
    resolve: sharedResolve,
    test: {
      name: "integration",
      include: [
        "tests/integration/**/*.test.ts",
        "packages/*/tests/integration/**/*.test.ts",
      ],
      exclude: [
        ...neverVitest,
        "tests/unit/**",
        "tests/security/**",
        "packages/*/tests/unit/**",
        "packages/*/tests/security/**",
      ],
    },
      }),
      defineProject({
    resolve: sharedResolve,
    test: {
      name: "security",
      include: [
        "tests/security/**/*.test.ts",
        "packages/*/tests/security/**/*.test.ts",
      ],
      exclude: [
        ...neverVitest,
        "tests/unit/**",
        "tests/integration/**",
        "packages/*/tests/unit/**",
        "packages/*/tests/integration/**",
      ],
    },
      }),
    ],
  },
});
```

Create one trivial `expect(true).toBe(true)` discovery marker in each of `tests/unit/workspace-discovery.test.ts`, `tests/integration/workspace-discovery.test.ts`, and `tests/security/workspace-discovery.test.ts`. Run these smoke checks and compare the lists: each marker must appear exactly once, only under its matching named project; perf and E2E files must appear in none.

The shared `resolve.alias` maps `@/` to `apps/web/src/` for repository-root unit, integration, and security tests. `apps/web/tsconfig.json` uses the matching TypeScript path; do not install a second path-resolution plugin. The public-gallery plan exercises this mapping through its real `@/server/...` and `@/features/...` unit imports; this task's three deliberately dependency-free markers prove only project discovery and isolation.

Use these exact marker files:

```ts
// tests/unit/workspace-discovery.test.ts
import { expect, it } from "vitest";
it("unit workspace discovery marker", () => expect(true).toBe(true));
```

```ts
// tests/integration/workspace-discovery.test.ts
import { expect, it } from "vitest";
it("integration workspace discovery marker", () => expect(true).toBe(true));
```

```ts
// tests/security/workspace-discovery.test.ts
import { expect, it } from "vitest";
it("security workspace discovery marker", () => expect(true).toBe(true));
```

```bash
pnpm vitest list --project unit
pnpm vitest list --project integration
pnpm vitest list --project security
```

- [ ] **Step 2: Write the failing liveness E2E test**

Create `apps/web/tests/e2e/smoke.spec.ts`:

```ts
import { expect, test } from "@playwright/test";

test("health/live proves only process liveness", async ({ request }) => {
  const response = await request.get("/api/health/live");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: "ok" });
});
```

Configure `playwright.config.ts` to run `pnpm --filter @team-photo/web dev` on `127.0.0.1:3100`, use that base URL, and retain traces on first retry.

- [ ] **Step 3: Run the E2E test and verify the missing app fails**

Run: `corepack enable && pnpm install --frozen-lockfile=false && pnpm test:e2e -- apps/web/tests/e2e/smoke.spec.ts`

Expected: FAIL because the Next.js app or `/api/health/live` does not yet exist.

- [ ] **Step 4: Add the minimal application and liveness route**

Implement the route without importing environment parsing, DB, or OSS modules:

```ts
export async function GET(): Promise<Response> {
  return Response.json(
    { status: "ok" },
    { headers: { "Cache-Control": "no-store" } },
  );
}
```

Set strict TypeScript options (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`) in `tsconfig.base.json`. Define browser-safe CSP, `X-Content-Type-Options`, `Referrer-Policy`, and frame protection in `next.config.ts`; do not add upload-page-specific headers in this task.

`.env.example` lists `DATABASE_URL`, `ADMIN_SESSION_PEPPER`, `INITIAL_OWNER_TOKEN_DIGEST`, `OSS_MASTER_KEY_CURRENT_ID`, `OSS_MASTER_KEY_CURRENT_B64`, `OSS_MASTER_KEY_PREVIOUS_ID`, and `OSS_MASTER_KEY_PREVIOUS_B64`, with comments describing base64/length requirements and no usable secrets.

- [ ] **Step 5: Verify workspace health**

Run:

```bash
pnpm test
pnpm test:integration
pnpm test:security
pnpm test:e2e -- apps/web/tests/e2e/smoke.spec.ts
pnpm typecheck
pnpm lint
pnpm build
```

Expected: all commands PASS; each Vitest command discovers only its named-project marker, and liveness returns `200` even when `DATABASE_URL` points to an unavailable database because the route never loads DB composition.

- [ ] **Step 6: Commit the bootstrap**

```bash
git add .gitignore package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json eslint.config.mjs vitest.config.ts playwright.config.ts .env.example apps packages tests
git commit -m "chore: bootstrap team photo workspace"
```

---

### Task 2: Add PostgreSQL Migrations, Transaction Contracts, and Readiness

**Files:**
- Create: `packages/db/drizzle.config.ts`
- Create: `packages/db/src/client.ts`
- Create: `packages/db/src/migrate.ts`
- Create: `packages/db/src/cli/migrate-test.ts`
- Create: `packages/db/src/cli/reset-test.ts`
- Modify: `package.json`
- Modify: `apps/web/package.json`
- Modify: `packages/db/package.json`
- Modify: `packages/testkit/package.json`
- Modify: `pnpm-lock.yaml`
- Create: `packages/db/migrations/0001_core.sql`
- Create: `packages/db/tests/integration/migrations.test.ts`
- Create: `packages/testkit/src/postgres.ts`
- Modify: `packages/db/src/index.ts`
- Modify: `packages/testkit/src/index.ts`
- Create: `apps/web/src/server/env.ts`
- Create: `apps/web/src/server/composition.ts`
- Create: `apps/web/src/app/api/health/ready/route.ts`

**Interfaces:**
- Consumes: root Vitest integration project and package aliases from Task 1.
- Produces: `DbClient`, `DbTransaction`, `withTransaction<T>()`, `createDbClient()`, `runMigrations()`, `assertMigrationCompatibility()`, executable package commands `migrate:test`/`reset:test`, PostgreSQL test harness, and `GET /api/health/ready`.

- [ ] **Step 1: Write failing migration and rollback tests**

Create `packages/db/tests/integration/migrations.test.ts` with these assertions. Keep the expected inventory explicit: every later task that creates a migration modifies this test and the readiness version in the same commit.

```ts
it("migrates an empty PostgreSQL 17 database exactly once", async () => {
  await runMigrations(pool);
  await runMigrations(pool);
  const rows = await pool.query(
    "select version from app_schema_migrations order by version",
  );
  expect(rows.rows.map((row) => row.version)).toEqual(["0001_core"]);
});

it("rolls back all writes when a transaction callback throws", async () => {
  await expect(
    db.withTransaction(async (tx) => {
      await tx.execute(sql`insert into test_transaction_probe(id) values (1)`);
      throw new Error("force rollback");
    }),
  ).rejects.toThrow("force rollback");
  expect(await countProbeRows(pool)).toBe(0);
});
```

The test harness starts `postgres:17-alpine` through Testcontainers, passes its URL to `createDbClient`, migrates before each suite, and drops resources after the suite.

- [ ] **Step 2: Run the integration test and verify missing migrations fail**

Run: `pnpm test:integration -- packages/db/tests/integration/migrations.test.ts`

Expected: FAIL because `runMigrations`, `createDbClient`, and `0001_core.sql` do not exist.

- [ ] **Step 3: Define exact DB transaction contracts**

Before importing an adapter, record dependency ownership with exact manifest versions and regenerate `pnpm-lock.yaml`: `@team-photo/db` owns runtime `drizzle-orm@0.45.2` and `pg@8.23.0`, development `drizzle-kit@0.31.10`, `@types/pg@8.21.0`, `tsx@4.20.5`, and `@team-photo/testkit@workspace:*`; `@team-photo/testkit` owns runtime `testcontainers@12.1.0`; `@team-photo/web` owns runtime `@team-photo/db@workspace:*`. Keep the Task 1 `server-only@0.0.1` dependency in `@team-photo/db`. Add exact root scripts `"migrate:test": "pnpm --filter @team-photo/db migrate:test"` and `"reset:test": "pnpm --filter @team-photo/db reset:test"`. Run `pnpm install --lockfile-only` after editing these manifests and reject any lockfile diff that introduces a second version of a pinned toolchain package.

Implement and export:

```ts
export interface DbTransaction {
  execute<TResult>(query: SQL<TResult>): Promise<TResult>;
}

export interface DbClient extends DbTransaction {
  withTransaction<T>(work: (tx: DbTransaction) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function createDbClient(databaseUrl: string): DbClient;
export async function runMigrations(client: DbClient): Promise<void>;
export async function assertMigrationCompatibility(
  client: DbClient,
  expectedLatest: string,
): Promise<void>;
```

`0001_core.sql` creates `app_schema_migrations` and `system_settings`, enables `pgcrypto`, and every later migration uses `gen_random_uuid()` as the database default for UUID primary keys unless the application explicitly supplies one. The integration test creates `test_transaction_probe` as a temporary table so production schema stays clean. `system_settings` has singleton `id = 1`, `max_file_bytes`, `default_event_max_file_bytes`, timestamps, and decimal-byte checks for `10_000_000 <= default <= hard <= 5_000_000_000`; seed both byte limits to `500_000_000`. Business upload limits use SI MB/GB; only multipart part and fingerprint-window sizes use binary MiB.

Add `tsx@4.20.5` as a locked development dependency of `@team-photo/db`, then expose exact package scripts `"migrate:test": "tsx src/cli/migrate-test.ts"` and `"reset:test": "tsx src/cli/reset-test.ts"`. By default each CLI starts an ephemeral `postgres:17-alpine` Testcontainer, performs its operation, and tears it down before exit; with an explicit `TEST_DATABASE_URL`, it accepts only a URL marked as a disposable test database and rejects a production-shaped target. `migrate:test` applies migrations twice and verifies idempotency; `reset:test` proves drop/recreate against the disposable target. Later root scripts delegate exactly to `pnpm --filter @team-photo/db migrate:test` and `reset:test`, so every standalone command in later plans works on a clean machine without inheriting a Vitest process's container; no plan may refer to an unspecified migration entry point.

- [ ] **Step 4: Implement readiness with redacted failures**

Parse server environment using Zod in `apps/web/src/server/env.ts`. Build production dependencies once in `composition.ts`. The readiness route runs `select 1` and `assertMigrationCompatibility(db, REQUIRED_SCHEMA_VERSION)`; `REQUIRED_SCHEMA_VERSION` starts as `0001_core` and each migration-creating task updates it in the same commit, ending at `0004_events` in Task 7.

Return only:

```ts
type ReadyResponse =
  | { status: "ready" }
  | { status: "not_ready"; code: "DATABASE_UNAVAILABLE" | "MIGRATION_MISMATCH" };
```

Never include a connection string, SQL text, hostname, or raw exception.

- [ ] **Step 5: Verify migrations, readiness, and rollback**

Run:

```bash
pnpm test:integration -- packages/db/tests/integration/migrations.test.ts
pnpm typecheck
pnpm lint
```

Expected: integration tests PASS; stopping the container makes readiness return redacted `503`, while `/api/health/live` remains `200`.

- [ ] **Step 6: Commit database foundation**

```bash
git add package.json apps/web/package.json packages/db packages/testkit pnpm-lock.yaml apps/web/src/server apps/web/src/app/api/health/ready
git commit -m "feat: add postgres foundation and readiness"
```

---

### Task 3: Implement Administrator Initialization, Authentication, and Sessions

**Files:**
- Modify: `apps/web/package.json`
- Modify: `apps/web/src/server/composition.ts`
- Modify: `packages/db/package.json`
- Modify: `pnpm-lock.yaml`
- Modify: `packages/db/tests/integration/migrations.test.ts`
- Create: `packages/contracts/src/admin.ts`
- Create: `packages/contracts/src/errors.ts`
- Modify: `packages/contracts/src/index.ts`
- Create: `packages/db/src/schema/admin.ts`
- Create: `packages/db/migrations/0002_admin.sql`
- Create: `packages/db/src/domain/password.ts`
- Create: `packages/db/src/domain/session-token.ts`
- Create: `packages/db/src/domain/csrf.ts`
- Create: `packages/db/src/repositories/admin-repository.ts`
- Create: `packages/db/src/services/administrator-service.ts`
- Modify: `packages/db/src/index.ts`
- Create: `packages/db/tests/integration/admin-auth.test.ts`
- Create: `apps/web/src/server/http/problem.ts`
- Create: `apps/web/src/server/http/security.ts`
- Create: `apps/web/src/app/api/admin/initialize/route.ts`
- Create: `apps/web/src/app/api/admin/auth/login/route.ts`
- Create: `apps/web/src/app/api/admin/auth/logout/route.ts`
- Create: `apps/web/src/app/(admin)/admin/login/page.tsx`
- Create: `apps/web/tests/e2e/admin-auth.spec.ts`

**Interfaces:**
- Consumes: `DbClient`, `DbTransaction`, migration runner, server environment, and HTTP error mapping from Tasks 1–2.
- Produces: `AdminRole`, `AdminPrincipal`, `AdministratorView`, `IssuedAdminSession`, `initializeOwner()`, `loginAdministrator()`, `authenticateAdminSession()`, `logoutAdministrator()`, and reusable secure-cookie/CSRF behavior.

- [ ] **Step 1: Write failing auth integration tests**

Cover the security invariants explicitly:

```ts
it("allows exactly one owner initialization under concurrency", async () => {
  const attempts = await Promise.allSettled([
    service.initializeOwner(validInitializationInput),
    service.initializeOwner(validInitializationInput),
  ]);
  expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(await repository.countAdministrators()).toBe(1);
});

it("stores only the HMAC digest of an issued session token", async () => {
  const result = await service.loginAdministrator(validCredentials);
  const stored = await repository.findSessionById(result.session.sessionId);
  expect(stored?.tokenDigest).not.toContain(result.session.token);
  expect(stored?.tokenDigest).toHaveLength(64);
});

it.each(["expired", "revoked"])("rejects a %s session", async (state) => {
  const token = await sessionFixture(state);
  await expect(service.authenticateAdminSession(token)).rejects.toMatchObject({
    code: "ADMIN_SESSION_INVALID",
  });
});
```

Also assert invalid initialization token, duplicate normalized username, disabled administrator, wrong password, and session revocation on logout.

- [ ] **Step 2: Run tests and verify auth symbols are absent**

Run: `pnpm test:integration -- packages/db/tests/integration/admin-auth.test.ts`

Expected: FAIL because admin schema and services are not implemented.

- [ ] **Step 3: Lock authentication and workspace dependencies**

Add exact `argon2@0.45.1` to `@team-photo/db` runtime dependencies. Add `@team-photo/contracts@workspace:*` to `@team-photo/db` and `@team-photo/web`; retain the `@team-photo/db@workspace:*` web dependency from Task 2. These are the only new dependencies for authentication because Argon2 ships its own TypeScript declarations and token/HMAC primitives use `node:crypto`. Regenerate `pnpm-lock.yaml`, then run `pnpm install --frozen-lockfile` to prove every import resolves from its declaring package without relying on root hoisting.

- [ ] **Step 4: Add admin/session schema and contracts**

`0002_admin.sql` creates:

```sql
create type admin_role as enum ('owner', 'admin');
create type administrator_status as enum ('active', 'disabled');
create table administrators (id uuid primary key, username text not null, normalized_username text not null unique, password_hash text not null, role admin_role not null, status administrator_status not null default 'active', created_by uuid references administrators(id), last_login_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table admin_sessions (id uuid primary key, administrator_id uuid not null references administrators(id), token_digest char(64) not null unique, csrf_digest char(64) not null, expires_at timestamptz not null, revoked_at timestamptz, created_at timestamptz not null default now(), last_seen_at timestamptz not null default now());
create table admin_login_attempts (id uuid primary key, normalized_username_digest char(64) not null, ip inet, succeeded boolean not null, attempted_at timestamptz not null default now());
create index admin_login_attempts_rate_limit_idx on admin_login_attempts(normalized_username_digest, ip, attempted_at desc);
create table audit_logs (id uuid primary key, actor_kind text not null check (actor_kind in ('administrator','system')), actor_administrator_id uuid references administrators(id), action text not null, target_type text not null, target_id text not null, event_id uuid, before_summary jsonb, after_summary jsonb, ip inet, created_at timestamptz not null default now());
revoke update, delete on audit_logs from public;
```

In the same step, change `REQUIRED_SCHEMA_VERSION` to `"0002_admin"` and update the explicit migration inventory test to `0001_core, 0002_admin`.

Export exact contracts:

```ts
export type AdminRole = "owner" | "admin";
export interface AdminPrincipal { administratorId: string; sessionId: string; role: AdminRole }
export interface IssuedAdminSession { sessionId: string; token: string; csrfToken: string; expiresAt: Date }
export function initializeOwner(deps: AdministratorServiceDeps, input: { initializationToken: string; username: string; password: string }): Promise<AdministratorView>;
export function loginAdministrator(deps: AdministratorServiceDeps, input: { username: string; password: string }): Promise<{ administrator: AdministratorView; session: IssuedAdminSession }>;
export function authenticateAdminSession(deps: AdministratorServiceDeps, token: string): Promise<AdminPrincipal>;
```

- [ ] **Step 5: Implement authentication primitives and atomic initialization**

Use Argon2id with explicit memory/time/parallelism parameters, 32 random bytes for session and CSRF tokens, a 12-hour absolute session expiry, and HMAC-SHA-256 with `ADMIN_SESSION_PEPPER` before storage. Compare the deployment initialization token by hashing it and comparing against `INITIAL_OWNER_TOKEN_DIGEST` in constant time. Before password verification, enforce a database-backed limit of five failed attempts per normalized-username digest plus IP in 15 minutes; store every attempt and return the same public error for unknown users and wrong passwords.

Serialize owner initialization with a PostgreSQL advisory transaction lock, re-count administrators under that lock, create only role `owner`, and consume initialization by the persisted presence of any administrator. Never persist the raw deployment token.

- [ ] **Step 6: Add HTTP adapters and secure cookie assertions**

The login route sets a cookie named `admin_session` with:

```ts
{ httpOnly: true, secure: true, sameSite: "lax", path: "/", expires: session.expiresAt }
```

Logout validates same-origin plus session-bound CSRF, revokes the row, and expires the cookie. `apps/web/tests/e2e/admin-auth.spec.ts` verifies owner initialization, login redirect, logout, a rejected second initialization, and absence of password/session values in JSON and rendered HTML.

- [ ] **Step 7: Run focused and browser verification**

Run:

```bash
pnpm test:integration -- packages/db/tests/integration/admin-auth.test.ts
pnpm test:e2e -- apps/web/tests/e2e/admin-auth.spec.ts
pnpm typecheck
pnpm lint
```

Expected: all commands PASS; inspecting the login response shows `HttpOnly; Secure; SameSite=Lax`.

- [ ] **Step 8: Commit authentication**

```bash
git add apps/web/package.json packages/db/package.json pnpm-lock.yaml packages/contracts packages/db/migrations/0002_admin.sql packages/db/src/schema/admin.ts packages/db/src/domain packages/db/src/repositories/admin-repository.ts packages/db/src/services/administrator-service.ts packages/db/src/index.ts packages/db/tests/integration/admin-auth.test.ts packages/db/tests/integration/migrations.test.ts apps/web/src/server/composition.ts apps/web/src/server/http apps/web/src/app/api/admin apps/web/src/app/\(admin\)/admin/login apps/web/tests/e2e/admin-auth.spec.ts
git commit -m "feat: add administrator authentication"
```

---

### Task 4: Centralize Authorization, Administrator Management, and Audit Logging

**Files:**
- Create: `packages/db/src/schema/audit.ts`
- Create: `packages/db/src/domain/permissions.ts`
- Create: `packages/db/src/repositories/audit-repository.ts`
- Modify: `packages/db/src/services/administrator-service.ts`
- Modify: `packages/db/src/index.ts`
- Create: `packages/db/tests/unit/permissions.test.ts`
- Modify: `packages/db/tests/integration/admin-auth.test.ts`
- Create: `apps/web/src/app/api/admin/administrators/route.ts`
- Create: `apps/web/src/app/api/admin/audit-logs/route.ts`
- Create: `apps/web/src/app/(admin)/admin/layout.tsx`
- Create: `apps/web/src/app/(admin)/admin/administrators/page.tsx`
- Create: `apps/web/src/app/(admin)/admin/audit-logs/page.tsx`
- Modify: `apps/web/tests/e2e/admin-auth.spec.ts`

**Interfaces:**
- Consumes: authenticated `AdminPrincipal`, `DbClient.withTransaction`, and administrator repository from Task 3.
- Produces: the single permission matrix, `hasPermission()`, `requirePermission()`, append-only `AuditRepository`, and owner-only administrator create/reset/disable/role-change operations.

- [ ] **Step 1: Write the failing complete permission-matrix test**

Define every capability now so later services do not use ad hoc role checks:

```ts
export type Permission =
  | "events:manage"
  | "events:restore-archived"
  | "administrators:manage"
  | "templates:manage-default"
  | "storage:manage"
  | "photos:delete-permanently";
const expected: Record<AdminRole, Record<Permission, boolean>> = {
  owner: { "events:manage": true, "events:restore-archived": true, "administrators:manage": true, "templates:manage-default": true, "storage:manage": true, "photos:delete-permanently": true },
  admin: { "events:manage": true, "events:restore-archived": false, "administrators:manage": false, "templates:manage-default": false, "storage:manage": false, "photos:delete-permanently": false },
};
```

Iterate every role and permission and assert `hasPermission` exactly matches the table. Add integration cases proving an admin cannot create accounts, reset another password, elevate itself, or disable the last active owner.

- [ ] **Step 2: Run tests and verify centralized authorization is missing**

Run:

```bash
pnpm test -- packages/db/tests/unit/permissions.test.ts
pnpm test:integration -- packages/db/tests/integration/admin-auth.test.ts
```

Expected: FAIL because `permissions.ts` and audited management operations do not exist.

- [ ] **Step 3: Add append-only audit storage**

Map the `audit_logs` table already created by immutable migration `0002_admin.sql`; do not edit an applied migration in this task.

Define:

```ts
export interface AuditRepository {
  append(tx: DbTransaction, entry: AuditEntry): Promise<void>;
  list(actor: AdminPrincipal, filter: { eventId?: string; cursor?: string; limit: number }): Promise<{ items: AuditLogView[]; nextCursor: string | null }>;
}

export function requirePermission(
  principal: AdminPrincipal,
  permission: Permission,
): void;
```

Audit summaries allow identifiers, roles, status, and changed field names, but reject keys matching `password`, `secret`, `token`, `credential`, `ciphertext`, `nonce`, or `signedUrl` recursively.

- [ ] **Step 4: Implement owner-only administrator operations atomically**

Add exact service signatures:

```ts
export function createAdministrator(deps: AdministratorServiceDeps, actor: AdminPrincipal, input: { username: string; password: string; role: AdminRole; ip?: string }): Promise<AdministratorView>;
export function resetAdministratorPassword(deps: AdministratorServiceDeps, actor: AdminPrincipal, administratorId: string, newPassword: string): Promise<void>;
export function updateAdministratorAccess(deps: AdministratorServiceDeps, actor: AdminPrincipal, input: { administratorId: string; role: AdminRole; status: "active" | "disabled" }): Promise<AdministratorView>;
```

Every mutation calls `requirePermission(actor, "administrators:manage")`, locks the target and active-owner set, prevents removal of the last active owner, revokes sessions after password reset/disable, and writes audit in the same transaction. Inject an audit repository that throws and assert the administrator mutation rolls back.

- [ ] **Step 5: Add thin API/UI adapters and verify bypass resistance**

The mutation route authenticates the cookie, validates CSRF/origin, validates JSON with contracts, then calls the service. The page renders masked administrator DTOs only. `GET /api/admin/audit-logs` offers stable cursor pagination: both roles may filter event-related entries, while owner additionally sees system configuration and administrator entries. The E2E suite signs in as a regular admin, invokes the owner endpoint directly, and expects `403`—not merely a hidden button.

- [ ] **Step 6: Verify authorization and audit**

Run:

```bash
pnpm test -- packages/db/tests/unit/permissions.test.ts
pnpm test:integration -- packages/db/tests/integration/admin-auth.test.ts
pnpm test:e2e -- apps/web/tests/e2e/admin-auth.spec.ts
pnpm typecheck
pnpm lint
```

Expected: all commands PASS; audit-write failure rolls back the matching sensitive mutation.

- [ ] **Step 7: Commit RBAC and audit**

```bash
git add packages/db/src/schema/audit.ts packages/db/src/domain/permissions.ts packages/db/src/repositories/audit-repository.ts packages/db/src/services/administrator-service.ts packages/db/src/index.ts packages/db/tests apps/web/src/app/api/admin/administrators apps/web/src/app/api/admin/audit-logs apps/web/src/app/\(admin\)/admin apps/web/tests/e2e/admin-auth.spec.ts
git commit -m "feat: enforce administrator permissions and audit"
```

---

### Task 5: Store Versioned OSS Locations and Encrypt Credential Revisions

**Files:**
- Modify: `apps/web/package.json`
- Modify: `apps/web/src/server/composition.ts`
- Modify: `packages/oss/package.json`
- Modify: `pnpm-lock.yaml`
- Modify: `packages/db/tests/integration/migrations.test.ts`
- Create: `packages/contracts/src/storage.ts`
- Modify: `packages/contracts/src/index.ts`
- Create: `packages/db/src/schema/storage.ts`
- Create: `packages/db/migrations/0003_storage.sql`
- Create: `packages/db/src/repositories/storage-repository.ts`
- Create: `packages/db/src/services/storage-config-service.ts`
- Modify: `packages/db/src/index.ts`
- Create: `packages/db/tests/integration/storage-config.test.ts`
- Create: `packages/oss/src/credential-crypto.ts`
- Create: `packages/oss/src/credential-reencryptor.ts`
- Create: `packages/oss/src/runtime-resolver.ts`
- Create: `packages/oss/tests/credential-crypto.test.ts`
- Modify: `packages/oss/src/index.ts`
- Create: `apps/web/src/app/api/admin/storage-configs/route.ts`
- Create: `apps/web/src/app/api/admin/storage-configs/[configId]/versions/route.ts`
- Create: `apps/web/src/app/api/admin/storage-config-versions/[versionId]/credentials/route.ts`

**Interfaces:**
- Consumes: `storage:manage`, `AuditRepository`, transaction contracts, server key environment, and byte-limit settings from Tasks 2–4.
- Produces: immutable storage-location versions, mutable credential revisions, AES-GCM `CredentialKeyring`, masked storage DTOs, `StorageRuntimeResolver.resolve()`, and owner-only storage configuration endpoints.

- [ ] **Step 1: Write failing cryptography tests**

Create tests using deterministic fake keys but injected real random nonces:

```ts
it("uses a fresh 96-bit nonce and binds ciphertext to full AAD", async () => {
  const first = await encryptStorageSecret(input);
  const second = await encryptStorageSecret(input);
  expect(first.nonce).toHaveLength(12);
  expect(second.nonce).toHaveLength(12);
  expect(first.nonce).not.toEqual(second.nonce);
  await expect(
    decryptStorageSecret({ ...decryptInput, locationVersion: 2, encrypted: first }),
  ).rejects.toThrow("OSS_CREDENTIAL_DECRYPTION_FAILED");
});

it("reads current and previous keys but writes only the current key", async () => {
  expect(await decryptStorageSecret(previousKeyFixture)).toBe("old-secret");
  expect((await encryptStorageSecret(currentInput)).keyId).toBe("key-2026-08");
});
```

Also test that instance-role mode yields no encrypted secret and that logging/DTO serialization contains neither plaintext nor ciphertext fields.

- [ ] **Step 2: Write failing storage-version integration tests**

Assert:

1. changing Region/Bucket/Endpoint/CNAME creates location version `n + 1`;
2. rotating AccessKey creates credential revision `n + 1` under the same location version;
3. instance-role revision stores null AccessKey/ciphertext fields;
4. a regular administrator receives `FORBIDDEN`;
5. `StorageConfigurationView` exposes only `credentialMode`, `accessKeyIdMask`, and `hasSecret`;
6. failed audit append rolls back location/revision writes.

- [ ] **Step 3: Run tests and verify schema/crypto are absent**

Run:

```bash
pnpm test -- packages/oss/tests/credential-crypto.test.ts
pnpm test:integration -- packages/db/tests/integration/storage-config.test.ts
```

Expected: FAIL because credential crypto, schema, and services do not exist.

- [ ] **Step 4: Lock Alibaba OSS adapter and workspace dependencies**

Add exact runtime dependencies `ali-oss@6.23.0`, `@alicloud/sts20150401@1.2.0`, and `@team-photo/contracts@workspace:*` to `@team-photo/oss`; add exact development `@types/ali-oss@6.23.3`. Keep `server-only@0.0.1` from Task 1. Add `@team-photo/oss@workspace:*` to `@team-photo/web`, which already owns `@team-photo/db@workspace:*` and `@team-photo/contracts@workspace:*`. In foundation, `ali-oss` belongs to the server-only OSS adapter; the later browser-upload task also declares the same exact version directly in `@team-photo/web` before importing it client-side. The generated STS package owns role assumption; do not add an overlapping generic cloud client. Regenerate `pnpm-lock.yaml` and run `pnpm install --frozen-lockfile` before implementing imports.

- [ ] **Step 5: Add exact storage schema**

`0003_storage.sql` creates logical configs separately from immutable locations and credential revisions:

```sql
create table storage_configs (id uuid primary key, name text not null unique, created_by uuid not null references administrators(id), created_at timestamptz not null default now(), deleted_at timestamptz);
create table storage_config_versions (id uuid primary key, storage_config_id uuid not null references storage_configs(id), version integer not null check (version > 0), region text not null, internal_endpoint text not null, external_endpoint text not null, incoming_bucket text not null, publish_bucket text not null, image_cname text, sts_upload_role_arn text not null, sts_cleanup_role_arn text not null, sts_duration_seconds integer not null default 900 check (sts_duration_seconds = 900), cors_origin text not null, created_by uuid not null references administrators(id), created_at timestamptz not null default now(), unique (storage_config_id, version), check (sts_upload_role_arn <> sts_cleanup_role_arn));
create table storage_credential_revisions (id uuid primary key, storage_config_version_id uuid not null references storage_config_versions(id), revision integer not null check (revision > 0), mode text not null check (mode in ('instance-role','access-key')), access_key_id text, secret_ciphertext bytea, secret_nonce bytea check (secret_nonce is null or octet_length(secret_nonce)=12), secret_auth_tag bytea, key_id text, activated_at timestamptz not null default now(), superseded_at timestamptz, created_by uuid not null references administrators(id), unique(storage_config_version_id,revision));
create unique index storage_credentials_one_active on storage_credential_revisions(storage_config_version_id) where superseded_at is null;
create unique index storage_credentials_nonce_unique on storage_credential_revisions(key_id,secret_nonce) where secret_nonce is not null;
create table storage_config_test_runs (id uuid primary key, storage_config_version_id uuid not null references storage_config_versions(id), credential_revision_id uuid not null references storage_credential_revisions(id), status text not null check (status in ('passed','failed')), checks jsonb not null, public_error_code text, started_at timestamptz not null, completed_at timestamptz not null, created_by uuid not null references administrators(id));
```

In the same step, change `REQUIRED_SCHEMA_VERSION` to `"0003_storage"` and update the explicit migration inventory through `0003_storage`.

Add a CHECK requiring all encrypted fields in `access-key` mode and all of them null in `instance-role` mode. Add nullable `default_storage_config_version_id` to `system_settings`; deletion remains restricted once Task 7 creates the event FK. The Task 6 Drizzle mapping consumes `storage_config_test_runs` already present here, so this applied migration is never edited later.

- [ ] **Step 6: Implement AES-256-GCM and stable server-only contracts**

Define:

```ts
export type StorageCredentialInput = { mode: "instance-role" } | { mode: "access-key"; accessKeyId: string; accessKeySecret: string };
export interface EncryptedSecret { ciphertext: Uint8Array; nonce: Uint8Array; authTag: Uint8Array; keyId: string }
export interface CredentialKeyring { current(): { keyId: string; key: Uint8Array }; resolve(keyId: string): Uint8Array | undefined }
export interface StorageRuntimeConfig { versionId: string; region: string; internalEndpoint: string; externalEndpoint: string; incomingBucket: string; publishBucket: string; imageCname: string | null; stsUploadRoleArn: string; stsCleanupRoleArn: string; stsDurationSeconds: 900; corsOrigin: string; credential: { mode: "instance-role" } | { mode: "access-key"; accessKeyId: string; accessKeySecret: string } }
export interface StorageRuntimeResolver { resolve(versionId: string): Promise<StorageRuntimeConfig> }
```

Construct AAD from an unambiguous length-prefixed encoding of `configId`, location version, and credential revision. Zero temporary secret buffers when practical. Treat missing key IDs and authentication failures as the same public error code. `reencryptStorageCredentials(deps, batchSize)` reads current/previous keys, creates new-key revisions in bounded transactions, and is idempotent; `validateCredentialKeyCoverage(repository,keyring)` fails before retiring a key if any active ciphertext references an unavailable ID. Test interrupted resumption and full current-key coverage.

- [ ] **Step 7: Add owner-only routes and masked responses**

Routes authenticate, enforce CSRF/origin, validate exact HTTPS Origin, endpoint shape, upload-role ARN, and cleanup-role ARN, call the service, and serialize only `StorageConfigurationView`. The two role ARNs must be distinct and neither role may be the permanent credential identity itself. A Secret is accepted only in the credential mutation request and is never echoed even on validation or OSS errors. Add owner-only `updateUploadSizeSettings(actor,{hardMaxFileBytes,defaultEventMaxFileBytes})`, enforcing decimal-byte limits `10_000_000 <= default <= hard <= 5_000_000_000` and auditing the change.

- [ ] **Step 8: Verify persistence, key rotation, and response secrecy**

Run:

```bash
pnpm test -- packages/oss/tests/credential-crypto.test.ts
pnpm test:integration -- packages/db/tests/integration/storage-config.test.ts
pnpm typecheck
pnpm lint
```

Expected: all tests PASS, including wrong-AAD rejection and previous-key reads.

- [ ] **Step 9: Commit storage persistence and crypto**

```bash
git add apps/web/package.json packages/oss/package.json pnpm-lock.yaml packages/contracts packages/db/migrations/0003_storage.sql packages/db/src/schema/storage.ts packages/db/src/repositories/storage-repository.ts packages/db/src/services/storage-config-service.ts packages/db/src/index.ts packages/db/tests/integration/storage-config.test.ts packages/db/tests/integration/migrations.test.ts apps/web/src/server/composition.ts packages/oss apps/web/src/app/api/admin/storage-configs apps/web/src/app/api/admin/storage-config-versions
git commit -m "feat: version and encrypt oss configuration"
```

---

### Task 6: Test OSS Control-Plane Requirements and Gate Default Activation

**Files:**
- Create: `packages/oss/src/control-plane.ts`
- Create: `packages/oss/src/aliyun-control-plane.ts`
- Create: `packages/oss/tests/control-plane.test.ts`
- Modify: `packages/oss/src/index.ts`
- Create: `packages/testkit/src/fakes/oss-control-plane.ts`
- Modify: `packages/testkit/src/index.ts`
- Modify: `packages/contracts/src/storage.ts`
- Modify: `packages/db/src/schema/storage.ts`
- Modify: `packages/db/src/repositories/storage-repository.ts`
- Modify: `packages/db/src/services/storage-config-service.ts`
- Modify: `packages/db/tests/integration/storage-config.test.ts`
- Create: `apps/web/src/app/api/admin/storage-config-versions/[versionId]/test/route.ts`
- Create: `apps/web/src/app/api/admin/storage-config-versions/[versionId]/default/route.ts`
- Create: `apps/web/src/app/(admin)/admin/storage/page.tsx`
- Create: `apps/web/tests/e2e/storage-config.spec.ts`

**Interfaces:**
- Consumes: `StorageRuntimeResolver`, owner authorization, immutable version/revision persistence, audit, and fake clock from Tasks 4–5.
- Produces: `OssControlPlane`, `StorageTestReport`, `testStorageConfiguration()`, and `setDefaultStorageVersion()` with all-or-nothing activation gating.

- [ ] **Step 1: Write failing probe-contract tests**

Define a check name union so no required result can be silently omitted:

```ts
export type StorageCheckName = "incoming.bucket" | "incoming.region" | "incoming.versioning" | "incoming.abortIncompleteMultipartOneDay" | "publish.bucket" | "publish.region" | "publish.versioning" | "object.roundTrip" | "sts.uploadRole" | "sts.cleanupRole" | "cors.exactOrigin" | "cname.read";
export interface StorageCheckResult { name: StorageCheckName; status: "passed" | "failed" | "skipped"; code?: string }
export interface StorageTestReport { status: "passed" | "failed"; versionId: string; credentialRevisionId: string; checks: StorageCheckResult[]; completedAt: string }
```

Unit-test that `incoming.abortIncompleteMultipartOneDay` passes only when incoming contains an enabled rule whose action is `AbortIncompleteMultipartUpload` and `daysAfterInitiation === 1`. A rule that expires object versions after one day must fail this check.

Unit-test `sts.cleanupRole` with the exact cleanup role ARN from the versioned configuration. It passes only when the configured long-lived identity can assume that role and the role baseline does not grant Bucket listing or object mutation outside a session-policy intersection. Full one-prefix/exact-target negative tests remain in the raw-operations plan.

- [ ] **Step 2: Write failing activation-gate integration tests**

Parameterize every required check, make it fail in turn, and assert:

```ts
await expect(
  service.setDefaultStorageVersion(owner, candidateVersionId),
).rejects.toMatchObject({ code: "STORAGE_VERSION_NOT_TESTED" });

expect(await repository.getDefaultVersionId()).toBe(previousDefaultVersionId);
```

Also prove that rotating credentials invalidates the old report for activation because test runs bind both `versionId` and current `credentialRevisionId`.

- [ ] **Step 3: Run tests and observe missing control-plane behavior**

Run:

```bash
pnpm test -- packages/oss/tests/control-plane.test.ts
pnpm test:integration -- packages/db/tests/integration/storage-config.test.ts
```

Expected: FAIL because control-plane probes/test-run persistence/default gating are absent.

- [ ] **Step 4: Persist complete test reports**

Map the `storage_config_test_runs` table already created by immutable migration `0003_storage.sql`; do not modify that applied migration.

Never persist raw SDK exceptions, response headers, canonical requests, AccessKey IDs beyond their already-masked configuration field, or signed probe URLs.

- [ ] **Step 5: Implement the provider port and Alibaba adapter**

Define:

```ts
export interface BucketInspection { exists: boolean; regionMatches: boolean; versioningEnabled: boolean; lifecycleRules: ReadonlyArray<{ enabled: boolean; action: "AbortIncompleteMultipartUpload" | "ExpireObject" | "ExpireVersion"; daysAfterInitiation?: number }> }
export interface OssControlPlane {
  inspectBucket(input: { runtime: StorageRuntimeConfig; bucket: "incoming" | "publish" }): Promise<BucketInspection>;
  roundTripObject(runtime: StorageRuntimeConfig): Promise<{ passed: boolean }>;
  testUploadRole(runtime: StorageRuntimeConfig): Promise<{ passed: boolean }>;
  testCleanupRole(runtime: StorageRuntimeConfig): Promise<{ passed: boolean }>;
  inspectCors(runtime: StorageRuntimeConfig): Promise<{ exactOriginMatches: boolean }>;
  probeCname(runtime: StorageRuntimeConfig): Promise<{ readable: boolean }>;
}
```

The round trip uses an unpredictable dedicated test key, verifies content, and deletes it in `finally`. Instance-role and AccessKey modes share the same report contract. The optional CNAME check is `skipped` only when `imageCname` is null; otherwise unreadable is failed.

- [ ] **Step 6: Implement test and activation services**

`testStorageConfiguration` runs all checks, records each stable code, and returns a masked report. `setDefaultStorageVersion` locks `system_settings`, resolves the current credential revision, requires the newest completed report for that exact pair to be passed with the complete required check set, updates the default, and appends audit in one transaction.

- [ ] **Step 7: Add owner UI/API and browser failure-path test**

The storage page shows masked credentials, immutable version rows, per-check results, and default status. Playwright creates a candidate using a fake control plane, makes `incoming.abortIncompleteMultipartOneDay` fail, asserts the old default remains, fixes the fake, retests, and activates the candidate. A regular admin direct POST receives `403`.

- [ ] **Step 8: Verify complete gating**

Run:

```bash
pnpm test -- packages/oss/tests/control-plane.test.ts
pnpm test:integration -- packages/db/tests/integration/storage-config.test.ts
pnpm test:e2e -- apps/web/tests/e2e/storage-config.spec.ts
pnpm typecheck
pnpm lint
```

Expected: all commands PASS; every required failed check preserves the prior default.

- [ ] **Step 9: Commit OSS connection gating**

```bash
git add packages/oss packages/testkit packages/contracts/src/storage.ts packages/db/src/schema/storage.ts packages/db/src/repositories/storage-repository.ts packages/db/src/services/storage-config-service.ts packages/db/tests/integration/storage-config.test.ts apps/web/src/app/api/admin/storage-config-versions apps/web/src/app/\(admin\)/admin/storage apps/web/tests/e2e/storage-config.spec.ts
git commit -m "feat: gate oss defaults on connection checks"
```

---

### Task 7: Seed the Template and Create Version-Pinned Events

**Files:**
- Modify: `apps/web/src/server/composition.ts`
- Modify: `packages/db/tests/integration/migrations.test.ts`
- Create: `packages/contracts/src/events.ts`
- Modify: `packages/contracts/src/index.ts`
- Create: `packages/db/src/schema/events.ts`
- Create: `packages/db/migrations/0004_events.sql`
- Create: `packages/db/src/domain/template.ts`
- Create: `packages/db/src/repositories/event-repository.ts`
- Create: `packages/db/src/services/event-service.ts`
- Modify: `packages/db/src/index.ts`
- Create: `packages/db/tests/unit/template.test.ts`
- Create: `packages/db/tests/integration/events.test.ts`
- Create: `apps/web/src/app/api/admin/events/route.ts`
- Create: `apps/web/src/app/api/admin/events/[eventId]/route.ts`
- Create: `apps/web/src/app/api/admin/template-versions/[versionId]/default/route.ts`
- Create: `apps/web/src/app/(admin)/admin/events/page.tsx`
- Create: `apps/web/src/app/(admin)/admin/events/[eventId]/page.tsx`

**Interfaces:**
- Consumes: tested default storage version, `events:manage`, transaction/audit contracts, and authenticated admin shell.
- Produces: `Event`, `EventStatus`, `EventFeatureFlags`, `EventPresentation`, `EventPublicSummary`, browser-safe `EventUploadPolicy`, the `@team-photo/db` port `EventUploadPolicyReader.findBySlug()`, idempotent `depth-gallery-v1` seed, `createEvent()`, and `updateEvent()`.

- [ ] **Step 1: Write failing template-default unit tests**

Use the exact public contract:

```ts
export type EventStatus = "draft" | "live" | "ended" | "archived";
export interface EventFeatureFlags { searchEnabled: boolean; autoplayEnabled: boolean; shareEnabled: boolean; publicDownloadEnabled: boolean }
export interface EventPresentation extends EventFeatureFlags { coverFocus: { x: number; y: number }; coverHeight: number; overlayOpacity: number; titleAlignment: "left" | "center" | "right"; themeColor: string; slideshowIntervalSeconds: 2 | 5 | 10 | 15; transitionIntensity: "standard" | "reduced" }
```

Assert `depth-gallery-v1` defaults to all four flags true, interval `5`, intensity `standard`, centered focus, valid theme color, and a schema version. Reject invalid focus, opacity, color, interval, and intensity.

- [ ] **Step 2: Write failing event integration tests**

Test that creation:

- begins in `draft`;
- copies the template default JSON into an event-owned presentation row;
- pins exact `template_version_id` and tested `storage_config_version_id`;
- rejects an untested storage version;
- rejects `maxFileBytes` above the system hard maximum or below `10_000_000` bytes (10 MB);
- retains its presentation after the owner changes the system default template;
- uses a unique normalized slug and validates upload window ordering;
- permits all administrators to create/edit non-archived events.

- [ ] **Step 3: Run tests and verify event symbols are missing**

Run:

```bash
pnpm test -- packages/db/tests/unit/template.test.ts
pnpm test:integration -- packages/db/tests/integration/events.test.ts
```

Expected: FAIL because template/event schema and service do not exist.

- [ ] **Step 4: Add immutable template/event schema**

`0004_events.sql` creates:

```sql
create type event_status as enum ('draft','live','ended','archived');
create table template_versions (id uuid primary key, template_key text not null, version integer not null check(version>0), config_schema_version integer not null check(config_schema_version>0), default_presentation jsonb not null, created_at timestamptz not null default now(), unique(template_key,version));
create table events (id uuid primary key, slug text not null unique, status event_status not null default 'draft', name text not null, description text not null default '', event_date date, location text, accept_uploads boolean not null default true, upload_starts_at timestamptz, upload_ends_at timestamptz, max_file_bytes bigint not null, template_version_id uuid not null references template_versions(id) on delete restrict, storage_config_version_id uuid not null references storage_config_versions(id) on delete restrict, view_count bigint not null default 0 check(view_count>=0), created_by uuid not null references administrators(id), live_at timestamptz, ended_at timestamptz, archived_at timestamptz, row_version bigint not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), check(upload_starts_at is null or upload_ends_at is null or upload_starts_at<upload_ends_at));
create table event_presentations (event_id uuid primary key references events(id) on delete cascade, cover_focus_x double precision not null check(cover_focus_x between 0 and 1), cover_focus_y double precision not null check(cover_focus_y between 0 and 1), cover_height integer not null check(cover_height>0), overlay_opacity double precision not null check(overlay_opacity between 0 and 1), title_alignment text not null check(title_alignment in ('left','center','right')), theme_color char(7) not null, search_enabled boolean not null default true, autoplay_enabled boolean not null default true, share_enabled boolean not null default true, public_download_enabled boolean not null default true, slideshow_interval_seconds integer not null default 5 check(slideshow_interval_seconds in (2,5,10,15)), transition_intensity text not null default 'standard' check(transition_intensity in ('standard','reduced')), updated_at timestamptz not null default now());
create table event_view_sessions (event_id uuid not null references events(id) on delete cascade, visitor_digest char(64) not null, window_started_at timestamptz not null, last_seen_at timestamptz not null, primary key(event_id,visitor_digest));
create table event_assets (id uuid primary key, event_id uuid not null references events(id) on delete restrict, storage_config_version_id uuid not null references storage_config_versions(id) on delete restrict, object_key text not null, object_version_id text not null, mime_type text not null, byte_size bigint not null check(byte_size>=0), checksum text not null, width integer, height integer, source_kind text not null check(source_kind in ('upload','photo','style-copy')), source_asset_id uuid references event_assets(id) on delete set null, created_by uuid not null references administrators(id), created_at timestamptz not null default now(), superseded_at timestamptz, retain_until timestamptz, deleted_at timestamptz, unique(storage_config_version_id,object_key,object_version_id));
create table event_asset_bindings (event_id uuid not null references events(id) on delete cascade, slot text not null check(slot in ('desktop-cover','mobile-cover','logo','watermark')), asset_id uuid not null references event_assets(id) on delete restrict, updated_at timestamptz not null default now(), primary key(event_id,slot));
create table orphan_object_records (id uuid primary key, storage_config_version_id uuid not null references storage_config_versions(id), object_key text not null, object_version_id text not null, reason text not null, created_at timestamptz not null default now(), cleaned_at timestamptz);
```

Seed `depth-gallery-v1` version 1 with `insert ... on conflict do nothing`; never update an existing template row in place. Add `default_template_version_id` to `system_settings` and seed it once. The view/asset tables are created now so Tasks 8–9 only add mappings/services and never mutate an applied migration.

In the same step, change `REQUIRED_SCHEMA_VERSION` to `"0004_events"` and update the explicit migration inventory through `0004_events`.

- [ ] **Step 5: Implement event contracts and service boundaries**

Export:

```ts
export interface EventUploadPolicy { eventId: string; slug: string; status: EventStatus; acceptUploads: boolean; uploadStartsAt: Date | null; uploadEndsAt: Date | null; maxFileBytes: number; storageConfigVersionId: string }
export interface EventPublicSummary { id: string; slug: string; status: Exclude<EventStatus,"draft">; name: string; description: string; eventDate: string | null; location: string | null; viewCount: number; presentation: EventPresentation }
export function createEvent(deps: EventServiceDeps, actor: AdminPrincipal, input: CreateEventInput): Promise<Event>;
export function updateEvent(deps: EventServiceDeps, actor: AdminPrincipal, eventId: string, patch: UpdateEventInput): Promise<Event>;
export function setDefaultTemplateVersion(deps: EventServiceDeps, actor: AdminPrincipal, versionId: string): Promise<void>;
```

`EventUploadPolicy` remains a browser-safe DTO in `@team-photo/contracts`. Define `EventUploadPolicyReader` in `@team-photo/db` (where `DbTransaction` already lives) as `findBySlug(slug: string, tx?: DbTransaction): Promise<EventUploadPolicy | null>`; do not introduce a `contracts -> db` dependency. The functions authorize, lock/validate referenced defaults, deep-copy presentation JSON, write event and audit in one transaction, and never load a “current default” when reading an existing event. `setDefaultTemplateVersion` requires `templates:manage-default`, validates immutable schema compatibility, and affects only subsequently created events.

- [ ] **Step 6: Add thin routes and event editor**

Routes map validation/conflict/permission errors to stable problems. The editor exposes event content, upload window, event max size, presentation fields, and exact feature flags. It does not create upload/view QR codes; those belong to the upload plan.

- [ ] **Step 7: Verify template snapshots and version pinning**

Run:

```bash
pnpm test -- packages/db/tests/unit/template.test.ts
pnpm test:integration -- packages/db/tests/integration/events.test.ts
pnpm typecheck
pnpm lint
```

Expected: all commands PASS; existing events remain byte-for-byte unchanged after changing system defaults.

- [ ] **Step 8: Commit templates and event editing**

```bash
git add packages/contracts packages/db/migrations/0004_events.sql packages/db/src/schema/events.ts packages/db/src/domain/template.ts packages/db/src/repositories/event-repository.ts packages/db/src/services/event-service.ts packages/db/src/index.ts packages/db/tests apps/web/src/server/composition.ts apps/web/src/app/api/admin/events apps/web/src/app/\(admin\)/admin/events
git commit -m "feat: add version-pinned event templates"
```

---

### Task 8: Enforce the Event Lifecycle and Count Public Views

**Files:**
- Create: `packages/db/src/domain/event-lifecycle.ts`
- Create: `packages/db/src/domain/archive-blocker.ts`
- Modify: `packages/db/src/repositories/event-repository.ts`
- Modify: `packages/db/src/services/event-service.ts`
- Create: `packages/db/src/repositories/event-view-repository.ts`
- Create: `packages/db/src/services/event-view-service.ts`
- Modify: `packages/db/src/index.ts`
- Create: `packages/db/tests/unit/event-lifecycle.test.ts`
- Modify: `packages/db/tests/integration/events.test.ts`
- Create: `packages/db/tests/integration/event-views.test.ts`
- Create: `apps/web/src/app/api/admin/events/[eventId]/transition/route.ts`
- Modify: `apps/web/src/app/(admin)/admin/events/[eventId]/page.tsx`
- Create: `apps/web/tests/e2e/event-lifecycle.spec.ts`

**Interfaces:**
- Consumes: events, owner/admin permissions, transactions, audit, and fake clock from Tasks 2–7.
- Produces: pure lifecycle decision functions, fail-closed `EventArchiveBlockerReader`, shared `lockMutableEvent()`, serialized `transitionEvent()`, public/upload availability predicates, and `recordPublicEventView()` for the gallery plan.

- [ ] **Step 1: Write the complete failing state-machine table test**

Define the pure contract:

```ts
export interface ArchiveBlockers { nonTerminalUploadTickets: number; processingPhotos: number; activeMediaJobs: number }
export interface EventArchiveBlockerReader { get(eventId: string, tx: DbTransaction): Promise<ArchiveBlockers> }
export function decideEventTransition(input: { from: EventStatus; to: EventStatus; actorRole: AdminRole; blockers: ArchiveBlockers }): { allowed: true } | { allowed: false; code: string };
export function isEventPublic(status: EventStatus): boolean;
export function canCreateUploadBatch(event: Pick<EventUploadPolicy,"status"|"acceptUploads"|"uploadStartsAt"|"uploadEndsAt">, now: Date): boolean;
export function lockMutableEvent(tx: DbTransaction, eventId: string): Promise<{ id: string; status: Exclude<EventStatus,"archived"> }>;
```

Table-test every 4×4 transition. Permit only `draft→live`, `live→ended`, `ended→archived`, `ended→live`, and owner-only `archived→ended`. Test each archive blocker independently and combined. Assert public: `live/ended/archived`; new batch: `live` plus flag/window only; draft is neither.

- [ ] **Step 2: Write failing transaction/concurrency integration tests**

Test that `transitionEvent` locks the event row before reading blockers, rejects archive with the exact counts, prevents editing archived events, permits regular admin `ended→live`, and rejects regular admin `archived→ended`. Simulate a concurrent future blocker writer using the same event-row lock and prove one transaction waits, preventing an archive decision from racing a new blocker.

The initial foundation composition injects a `MissingArchiveBlockerReader` that throws `ARCHIVE_BLOCKER_READER_UNAVAILABLE`; it must never return zeros. The later upload/media plan replaces it with a PostgreSQL reader over migration `0005_upload_pipeline.sql`.

- [ ] **Step 3: Write failing 30-minute view-dedup tests**

Map the `event_view_sessions` table already created by immutable migration `0004_events.sql`; do not modify the applied migration.

Test same event/same digest at `t`, `t+29m59s`, and `t+30m` gives counted values `true`, `false`, `true`; another event or digest counts independently. Run two concurrent first views and assert exactly one counter increment.

- [ ] **Step 4: Run tests and verify lifecycle/view services fail**

Run:

```bash
pnpm test -- packages/db/tests/unit/event-lifecycle.test.ts
pnpm test:integration -- packages/db/tests/integration/events.test.ts packages/db/tests/integration/event-views.test.ts
```

Expected: FAIL because lifecycle decisions, transition serialization, and view repository are absent.

- [ ] **Step 5: Implement serialized transitions and archived read-only enforcement**

Define:

```ts
export function transitionEvent(deps: EventServiceDeps, actor: AdminPrincipal, eventId: string, to: EventStatus): Promise<Event>;
```

Inside one transaction: authorize, `SELECT ... FROM events WHERE id = $1 FOR UPDATE`, read blockers only for `ended→archived`, call the pure decision function, update timestamps/status/version, then append audit. Implement `lockMutableEvent()` with that exact row lock and stable `EVENT_ARCHIVED_READ_ONLY` failure; `updateEvent`, asset mutations, and future photo mutations call it before their own row locks. Document in `archive-blocker.ts` that future creation of non-terminal tickets, processing photos, and `queued|running|retry_wait` jobs must first lock this same event row in their transaction.

- [ ] **Step 6: Implement atomic view deduplication**

Export the exact gallery-facing service:

```ts
export function recordPublicEventView(deps: EventViewServiceDeps, eventId: string, visitorDigest: string, now: Date, tx?: DbTransaction): Promise<{ counted: boolean; viewCount: number }>;
```

Use `INSERT ... ON CONFLICT ... DO UPDATE ... WHERE event_view_sessions.window_started_at <= now - interval '30 minutes' RETURNING` inside a transaction, increment `events.view_count` only when a row inserts/rolls forward, and return the current count. The gallery HTTP adapter will create a 128-bit CSPRNG opaque visitor cookie, store it as `HttpOnly`, `Secure`, `SameSite=Lax`, HMAC it with a dedicated server pepper, and pass only the digest.

- [ ] **Step 7: Add lifecycle API/UI and E2E coverage**

The transition route returns `409` plus blocker counts when archival is blocked and `403` for owner-only restore. The editor disables archive with listed counts, renders archived data read-only, and tells the user to restore to `ended` before modification. Playwright covers all public/upload matrix states, admin restore refusal, owner restore, archive blocker refusal, and archived edit rejection.

- [ ] **Step 8: Verify lifecycle and view behavior**

Run:

```bash
pnpm test -- packages/db/tests/unit/event-lifecycle.test.ts
pnpm test:integration -- packages/db/tests/integration/events.test.ts packages/db/tests/integration/event-views.test.ts
pnpm test:e2e -- apps/web/tests/e2e/event-lifecycle.spec.ts
pnpm typecheck
pnpm lint
```

Expected: all commands PASS, including concurrent view deduplication and fail-closed archive composition.

- [ ] **Step 9: Commit lifecycle and view counting**

```bash
git add packages/db/src/domain/event-lifecycle.ts packages/db/src/domain/archive-blocker.ts packages/db/src/repositories/event-repository.ts packages/db/src/repositories/event-view-repository.ts packages/db/src/services/event-service.ts packages/db/src/services/event-view-service.ts packages/db/src/index.ts packages/db/tests apps/web/src/app/api/admin/events apps/web/src/app/\(admin\)/admin/events apps/web/tests/e2e/event-lifecycle.spec.ts
git commit -m "feat: enforce event lifecycle and view deduplication"
```

---

### Task 9: Store Immutable Event Assets and Deep-Copy Event Style

**Files:**
- Create: `packages/db/src/schema/event-assets.ts`
- Create: `packages/db/src/repositories/event-asset-repository.ts`
- Create: `packages/db/src/services/event-asset-service.ts`
- Create: `packages/oss/src/event-asset-store.ts`
- Modify: `packages/oss/src/index.ts`
- Modify: `packages/db/src/index.ts`
- Create: `packages/testkit/src/fakes/event-asset-store.ts`
- Modify: `packages/testkit/src/index.ts`
- Create: `packages/db/tests/integration/event-assets.test.ts`
- Create: `apps/web/src/app/api/admin/events/[eventId]/assets/route.ts`
- Create: `apps/web/src/app/api/admin/events/[eventId]/copy-style/route.ts`
- Modify: `apps/web/src/app/(admin)/admin/events/[eventId]/page.tsx`
- Create: `apps/web/tests/e2e/event-style-copy.spec.ts`

**Interfaces:**
- Consumes: version-pinned events/presentations, archived-read-only enforcement, event-bound storage version, `events:manage`, audit, and transaction contracts.
- Produces: immutable `EventAsset`, `EventAssetStore`, `replaceEventAsset()`, `createEventAssetFromPhoto()`, and `copyEventStyle()` without retaining live photo/source-asset dependencies.

- [ ] **Step 1: Write failing immutable-asset integration tests**

Define slots and sources:

```ts
export type EventAssetSlot = "desktop-cover" | "mobile-cover" | "logo" | "watermark";
export type EventAssetSource = { kind: "upload"; bytes: Uint8Array; mimeType: string } | { kind: "photo"; photoId: string; frozenObject: StoredObjectRef };
export interface EventAssetStore {
  putImmutable(input: { eventId: string; slot: EventAssetSlot; storage: StorageRuntimeConfig; bytes: Uint8Array; mimeType: string }): Promise<StoredObjectRef>;
  copyImmutable(input: { source: StoredObjectRef; targetEventId: string; slot: EventAssetSlot; storage: StorageRuntimeConfig }): Promise<StoredObjectRef>;
}
```

Test that replacing a binding creates a new unpredictable object key and row, keeps the old row with `superseded_at` and `retain_until = now + 30 days`, and rejects archived events. Test photo selection copies bytes/object version into a new event-owned key; deleting/hiding the source fixture afterward leaves the cover readable.

- [ ] **Step 2: Write failing style-copy tests**

Create a source with all four asset slots and non-default presentation. Copy style to a target and assert:

- target presentation equals source values using exact field names;
- every target `event_assets.id`, `object_key`, and object version differs from source;
- every binding belongs to the target event;
- source deletion does not break target assets;
- target name, description, date, location, view count, photos, tokens, and QR data are unchanged/not copied;
- a failure on the third object copy leaves target presentation/bindings unchanged and records created orphan refs for cleanup rather than binding partial results.

- [ ] **Step 3: Run tests and verify asset services are absent**

Run: `pnpm test:integration -- packages/db/tests/integration/event-assets.test.ts`

Expected: FAIL because asset schema/store/service do not exist.

- [ ] **Step 4: Add immutable asset and binding schema**

Map `event_assets`, `event_asset_bindings`, and `orphan_object_records` already created by immutable migration `0004_events.sql`; do not modify that applied migration.

Repository binding methods assert the asset event matches the binding event. Asset deletion itself is not implemented here; the lifecycle cleaner plan consumes `retain_until` and orphan records.

- [ ] **Step 5: Implement immutable object keys and replacement transaction**

The OSS adapter produces a target-owned key such as `event-assets/{randomShard}/{eventUuid}/{assetUuid}` with no user filename. `replaceEventAsset` verifies non-archived state while holding the event row lock, uploads/copies the immutable object, then in one DB transaction inserts the asset, supersedes the old binding with 30-day retention, binds the new asset, and appends audit. If DB commit fails after object creation, persist an orphan record through a recovery transaction using the returned exact key/version.

Export:

```ts
export function replaceEventAsset(deps: EventAssetServiceDeps, actor: AdminPrincipal, eventId: string, slot: EventAssetSlot, source: EventAssetSource): Promise<EventAssetView>;
export function createEventAssetFromPhoto(deps: EventAssetServiceDeps, actor: AdminPrincipal, eventId: string, slot: EventAssetSlot, source: { photoId: string }): Promise<EventAssetView>;
```

`createEventAssetFromPhoto()` accepts only `photoId` at its HTTP/service boundary. Inside the event-first transaction it loads a team-visible photo, requires a frozen exact source object, and derives the `StoredObjectRef` server-side before calling the internal asset-store adapter; no browser or route may submit Bucket/Key/version fields. The event asset never keeps a live FK to `photos`.

- [ ] **Step 6: Implement all-or-nothing style deep copy**

Export:

```ts
export function copyEventStyle(deps: EventAssetServiceDeps, actor: AdminPrincipal, sourceEventId: string, targetEventId: string): Promise<{ presentation: EventPresentation; assets: EventAssetView[] }>;
```

Lock source and target rows in UUID sort order to avoid deadlocks, reject archived target, copy each bound object to a target-owned immutable key, then atomically replace target presentation/bindings and append audit. On any object/DB failure, do not expose partial bindings; write exact successful-but-unbound refs to `orphan_object_records` for the later cleaner.

- [ ] **Step 7: Add event-editor APIs and E2E independence proof**

Routes enforce auth/CSRF/origin and never accept arbitrary object keys from the browser. The editor supports upload, choosing a trusted photo source, replacing/removing optional slots, desktop/mobile preview metadata, focus dragging, and copying style from another event. Playwright copies style, mutates/removes the source fixture, reloads the target, and proves its independent URLs/config remain intact.

- [ ] **Step 8: Run asset and full-foundation verification**

Run:

```bash
pnpm test:integration -- packages/db/tests/integration/event-assets.test.ts
pnpm test
pnpm test:integration
pnpm test:security
pnpm test:e2e
pnpm typecheck
pnpm lint
pnpm build
```

Expected: every command PASS; copied assets have distinct target-owned keys and no source-photo dependency.

- [ ] **Step 9: Commit immutable assets and style copy**

```bash
git add packages/db/src/schema/event-assets.ts packages/db/src/repositories/event-asset-repository.ts packages/db/src/services/event-asset-service.ts packages/db/src/index.ts packages/db/tests/integration/event-assets.test.ts packages/oss/src/event-asset-store.ts packages/oss/src/index.ts packages/testkit apps/web/src/app/api/admin/events apps/web/src/app/\(admin\)/admin/events apps/web/tests/e2e/event-style-copy.spec.ts
git commit -m "feat: deep-copy immutable event style assets"
```

---

## Cross-Plan Integration Contract

The upload/media plan starts at `packages/db/migrations/0005_upload_pipeline.sql`. It imports `EventUploadPolicyReader`, `DbClient`, and `DbTransaction` from `@team-photo/db`, imports the `EventUploadPolicy` DTO from `@team-photo/contracts`, and imports `StorageRuntimeResolver` from `@team-photo/oss`. Before creating any non-terminal upload ticket, processing photo, or `queued | running | retry_wait` media job, it locks the event row in the same transaction. It supplies the production `EventArchiveBlockerReader` that returns the exact foundation `ArchiveBlockers` fields: `nonTerminalUploadTickets`, `processingPhotos`, and `activeMediaJobs`.

The public-gallery plan imports `EventStatus`, `EventFeatureFlags`, `EventPresentation`, and `EventPublicSummary` from `@team-photo/contracts`, and `recordPublicEventView` from `@team-photo/db`. It creates or obtains an anonymous visitor cookie, stores only its HMAC digest, and calls the view service; it does not duplicate the 30-minute dedup algorithm.

The upload plan owns the standard-image administrator baseline: bulk `published↔hidden`, original download, failure listing/retry, and initial capability display. The raw/media/admin-operations plan modifies that baseline to add HEIC/TIFF/RAW capabilities and owns trash/restore-from-trash, permanent deletion/tombstones, and asset/orphan cleanup. Both reuse `AdminPrincipal`, `requirePermission`, `AuditRepository`, and the foundation event-row lock/read-only guard.

## Completion Gate

Before handing foundation work to downstream plans, run from repository root:

```bash
pnpm test
pnpm test:integration
pnpm test:security
pnpm test:e2e
pnpm typecheck
pnpm lint
pnpm build
git status --short
```

Expected: all verification commands PASS, and `git status --short` contains no uncommitted generated files. Confirm manually that browser/API DTO snapshots contain no password hash, session digest, CSRF digest, AccessKey Secret, encrypted credential fields, signed URLs, or raw OSS exceptions.
