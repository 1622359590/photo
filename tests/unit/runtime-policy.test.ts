import { readFile } from "node:fs/promises";

import { expect, it } from "vitest";

it("supports only Node 24 in production", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("../../package.json", import.meta.url), "utf8"),
  ) as { engines?: { node?: string } };

  expect(manifest.engines?.node).toBe(">=24.0.0 <25");
});
