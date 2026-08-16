import { readFile } from "node:fs/promises";

import { expect, it } from "vitest";

it("does not require optional PostgreSQL contrib extensions for a fresh install", async () => {
  const migration = await readFile(
    new URL("../../packages/db/src/migrations/0001_mvp_core.sql", import.meta.url),
    "utf8",
  );

  expect(migration).not.toMatch(/CREATE\s+EXTENSION\s+(?:IF\s+NOT\s+EXISTS\s+)?pgcrypto/i);
});
