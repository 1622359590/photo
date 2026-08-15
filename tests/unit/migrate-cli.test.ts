import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { expect, it } from "vitest";

const execute = promisify(execFile);

it("loads the migration program before reporting a missing database URL", async () => {
  const result = await execute("pnpm", ["db:migrate"], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: "" },
  }).catch((error: unknown) => error as { stderr: string });

  expect(result.stderr).toContain("DATABASE_URL is required");
});
