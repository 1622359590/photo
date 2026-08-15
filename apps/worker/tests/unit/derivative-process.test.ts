import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { runDerivativeSubprocess } from "../../src/derivative-process";

it("hard-kills derivative work that exceeds its deadline", async () => {
  const childPath = fileURLToPath(new URL("../fixtures/hanging-derivative.mjs", import.meta.url));
  let childPid = 0;

  await expect(
    runDerivativeSubprocess({
      inputPath: "/tmp/input.jpg",
      outputDir: "/tmp/output",
      timeoutMs: 100,
      childPath,
      onSpawn(pid) {
        childPid = pid;
      },
    }),
  ).rejects.toThrow("图片处理超时");

  expect(childPid).toBeGreaterThan(0);
  expect(() => process.kill(childPid, 0)).toThrow();
});
