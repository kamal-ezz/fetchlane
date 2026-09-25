import { defineConfig } from "@playwright/test";

// End-to-end tests drive the built Electron app against real sites, so they
// need network access. They run in CI's e2e job and on demand with
// `bun run test:e2e`, separately from the unit tests.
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
