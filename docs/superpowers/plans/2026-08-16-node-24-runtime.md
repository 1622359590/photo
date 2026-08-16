# Node 24 Runtime Compatibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Node.js 24 the only supported runtime for the Team Photo Album and prove the complete release path under Node.js 24.18.x.

**Architecture:** Keep runtime policy centralized in the root `package.json`, protect it with a manifest-level unit test, and align operator documentation and test descriptions with that policy. Do not change runtime application code unless an actual Node 24 verification failure demonstrates a compatibility defect.

**Tech Stack:** Node.js 24.18.x, pnpm 10.15.1, TypeScript 5.9, Vitest 3, Next.js 16, PostgreSQL 13+

## Global Constraints

- Support Node.js `>=24.0.0 <25` only.
- Keep pnpm pinned to `10.15.1`.
- Keep PostgreSQL requirements at version 13 or newer.
- Do not change APIs, database schema, application behavior, or production port 3200.
- Run every acceptance command with Node.js 24.18.x at the front of `PATH`.

---

### Task 1: Lock the repository to Node 24

**Files:**
- Create: `tests/unit/runtime-policy.test.ts`
- Modify: `package.json:12-14`
- Modify: `docs/deployment.md:3`
- Modify: `tests/unit/worker-startup.test.ts:7`

**Interfaces:**
- Consumes: the root package manifest's standard `engines.node` field.
- Produces: the exact repository runtime contract `engines.node = ">=24.0.0 <25"`.

- [ ] **Step 1: Write the failing runtime-policy test**

```ts
import { readFile } from "node:fs/promises";

import { expect, it } from "vitest";

it("supports only Node 24 in production", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("../../package.json", import.meta.url), "utf8"),
  ) as { engines?: { node?: string } };

  expect(manifest.engines?.node).toBe(">=24.0.0 <25");
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run with the currently supported Node 22 runtime so the existing engine declaration can be loaded:

```bash
PATH=/opt/homebrew/opt/node@22/bin:$PATH pnpm vitest run --project unit tests/unit/runtime-policy.test.ts
```

Expected: FAIL because the received value is `">=22.12.0 <23"`.

- [ ] **Step 3: Apply the minimal runtime policy change**

Change the root manifest to:

```json
"engines": {
  "node": ">=24.0.0 <25"
}
```

Change the first deployment sentence to begin:

```text
Use Node.js 24.0–24.x, pnpm 10.15.1, and PostgreSQL 13 or newer.
```

Rename the worker test to:

```ts
it("builds and starts the standalone worker under the supported Node runtime without the web-only sentinel", async () => {
```

- [ ] **Step 4: Run the focused test under Node 24.18 and verify GREEN without a root engine warning**

Run using the exact Node 24.18 binary selected during execution:

```bash
node -v
pnpm vitest run --project unit tests/unit/runtime-policy.test.ts tests/unit/worker-startup.test.ts
```

Expected: Node reports `v24.18.x`; both tests PASS; output contains no root `Unsupported engine` warning.

- [ ] **Step 5: Commit the runtime policy change**

```bash
git add package.json docs/deployment.md tests/unit/runtime-policy.test.ts tests/unit/worker-startup.test.ts
git commit -m "chore: support Node 24 runtime"
```

### Task 2: Prove the release path under Node 24.18

**Files:**
- Modify only if a verification failure demonstrates a Node 24 incompatibility; any such change requires its own RED/GREEN regression test before implementation.

**Interfaces:**
- Consumes: Node.js `v24.18.x`, pnpm `10.15.1`, PostgreSQL test database in `DATABASE_URL`.
- Produces: verified Web and Worker production artifacts compatible with Node 24.18.x.

- [ ] **Step 1: Verify dependency installation and database migration**

```bash
node -v
pnpm --version
pnpm install --frozen-lockfile
pnpm db:migrate
```

Expected: Node is `v24.18.x`, pnpm is `10.15.1`, install and migration exit 0, and no root engine warning appears.

- [ ] **Step 2: Run all automated test projects**

```bash
pnpm test
pnpm test:integration
pnpm test:security
```

Expected: every test file passes with zero unhandled errors.

- [ ] **Step 3: Run static checks and production builds**

```bash
pnpm typecheck
pnpm lint
pnpm build
```

Expected: all commands exit 0; Next.js emits the production route manifest; Worker emits `dist/index.mjs` and `dist/derivative-child.mjs`.

- [ ] **Step 4: Run the standalone Worker smoke check**

```bash
DATABASE_URL='postgresql://worker:password@127.0.0.1:5432/team_photo' \
OSS_MASTER_KEY_B64='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' \
pnpm worker:smoke
```

Expected: output contains `worker startup smoke ok` and exits 0. These values are isolated smoke-test inputs; production uses the deployment's real `DATABASE_URL` and `OSS_MASTER_KEY_B64`.

- [ ] **Step 5: Audit and publish**

```bash
git diff --check
git status --short
git log -2 --oneline
git push origin HEAD:main
git ls-remote origin refs/heads/main
```

Expected: no uncommitted implementation files remain, the runtime commit is the local HEAD, push succeeds, and the remote `main` SHA equals local HEAD.
