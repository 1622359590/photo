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
            "apps/worker/tests/unit/**/*.test.ts",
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
