# Node 24 Runtime Compatibility Design

## Goal

Run the Team Photo Album web process, media worker, database tools, and administrative CLI on the server's existing Node.js 24 runtime without affecting other projects on the host.

## Supported runtime

- Support Node.js `>=24.0.0 <25` only.
- Keep pnpm pinned to `10.15.1` through the root `packageManager` field.
- Keep PostgreSQL requirements unchanged at version 13 or newer.
- Do not change application behavior, API contracts, database schema, or production port 3200.

## Repository changes

1. Change the root `engines.node` declaration from Node 22 to `>=24.0.0 <25`.
2. Update deployment documentation to instruct operators to use Node 24.
3. Add a unit-level runtime-policy regression test that reads the root manifest and asserts the exact supported Node range.
4. Rename or generalize Node-22-specific worker startup test wording so it describes the supported runtime rather than an obsolete version.

## Verification

All release checks must run under Node.js 24.18.x:

- dependency installation with the frozen lockfile;
- database migration against PostgreSQL;
- unit, integration, and security tests;
- type checking and linting;
- production web and worker builds;
- standalone worker startup smoke test.

The change is accepted only if no unsupported-engine warning is emitted for the root project and every check exits successfully. If an application dependency fails under Node 24, keep the change unshipped and report the dependency rather than weakening verification.

## Deployment

After the change is pushed, the server keeps its existing Node.js 24.18.0 installation. Deployment consists of pulling `main`, enabling Corepack, activating pnpm 10.15.1, installing with the frozen lockfile, rerunning migrations, and rebuilding both applications. No global Node version switch is required, so other projects remain untouched.
