import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "apps/web/tests/e2e",
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3100",
    trace: "on-first-retry",
  },
  webServer: {
    command: "pnpm --filter @team-photo/web dev",
    url: "http://127.0.0.1:3100/api/health/live",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
