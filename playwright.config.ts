import { defineConfig } from "@playwright/test";

// Offline tests exercise the real desktop with a seeded temporary profile.
// The separate YouTube test checks live-site compatibility.
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 5 * 60_000,
  expect: { timeout: 60_000 },
  fullyParallel: false,
  workers: 1,
  // Real sites fail transiently now and then; one retry in CI absorbs that
  // without hiding a consistent failure.
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: { trace: "retain-on-failure" },
});
