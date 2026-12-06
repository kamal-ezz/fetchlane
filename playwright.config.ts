import { defineConfig } from "@playwright/test";

// Deterministic offline desktop tests exercise the built Electron app with a
// seeded temporary profile and SQLite database.
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 2 * 60_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: { trace: "retain-on-failure" },
});
