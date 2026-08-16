import { readFile } from "node:fs/promises";

import { expect, it } from "vitest";

it("exposes a network-reachable production web start command", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("../../apps/web/package.json", import.meta.url), "utf8"),
  ) as { scripts?: Record<string, string> };

  expect(manifest.scripts?.start).toBe("next start --hostname 0.0.0.0 --port 3200");
});
