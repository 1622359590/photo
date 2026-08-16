import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { expect, it } from "vitest";

const execute = promisify(execFile);

it("builds and starts the standalone worker under the supported Node runtime without the web-only sentinel", async () => {
  await execute("pnpm", ["--filter", "@team-photo/worker", "build"], {
    cwd: process.cwd(),
    env: process.env,
  });
  const result = await execute("pnpm", ["worker:smoke"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      WORKER_STARTUP_SMOKE: "1",
      DATABASE_URL: "postgresql://worker:password@127.0.0.1:5432/team_photo",
      OSS_MASTER_KEY_B64: Buffer.alloc(32, 5).toString("base64"),
    },
  });

  expect(result.stdout).toContain("worker startup smoke ok");

  await execute("node", [
    "--import",
    "tsx",
    "--input-type=module",
    "-e",
    `import("@team-photo/oss/node").then(({ issueSignedPut }) =>
      issueSignedPut({
        eventId: "11111111-1111-4111-8111-111111111111",
        fileName: "photo.jpg",
        contentType: "image/jpeg",
        sizeBytes: 1,
      }).catch((error) => {
        if (error instanceof Error && error.message.includes("Client Component")) throw error;
      })
    )`,
  ], {
    cwd: `${process.cwd()}/apps/worker`,
    env: { ...process.env, DATABASE_URL: "" },
  });

  const missingSecret = await execute("pnpm", ["--filter", "@team-photo/worker", "start"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      WORKER_STARTUP_SMOKE: "1",
      DATABASE_URL: "postgresql://worker:password@127.0.0.1:5432/team_photo",
      OSS_MASTER_KEY_B64: "",
    },
  }).catch((error: unknown) => error as { stderr: string });
  expect(missingSecret.stderr).toContain("OSS_MASTER_KEY_B64 is required");
});
