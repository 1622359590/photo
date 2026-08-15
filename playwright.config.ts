import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "apps/web/tests/e2e",
  // The MVP has one storage_settings row. Tests that temporarily point it at a
  // local OSS adapter must not overlap with gallery signing fixtures.
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:3100",
    trace: "on-first-retry",
  },
  webServer: {
    command: "pnpm --filter @team-photo/web dev",
    url: "http://127.0.0.1:3100/api/health/live",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
