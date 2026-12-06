import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron, expect, test } from "@playwright/test";
import type { ElectronAPI } from "../electron/preload";
import { cleanElectronEnv, seedBrokenTools, windowArgs } from "./offline-app";

test("packaged app opens Downloads and reads history", async () => {
  test.skip(
    process.env.FETCHLANE_TEST_PACKAGE !== "1",
    "Requires an unpacked distribution",
  );
  const output = resolve("dist-release.noindex");
  const platform = process.platform;
  const archSuffix = process.arch === "x64" ? "" : `-${process.arch}`;
  const platformKey =
    platform === "win32" ? "win" : platform === "darwin" ? "mac" : "linux";
  const folder = `${platformKey}${archSuffix}${platform === "darwin" ? "" : "-unpacked"}`;
  const executablePath = join(
    output,
    folder,
    platform === "darwin"
      ? "Fetchlane.app/Contents/MacOS/Fetchlane"
      : platform === "win32"
        ? "Fetchlane.exe"
        : "fetchlane",
  );
  const profile = mkdtempSync(join(tmpdir(), "fetchlane-packaged-"));
  // Stand-ins stop the app from downloading its tools during the test.
  seedBrokenTools(profile);
  try {
    const app = await electron.launch({
      executablePath,
      args: [`--user-data-dir=${profile}`, ...windowArgs()],
      env: cleanElectronEnv(),
    });
    try {
      const page = await app.firstWindow();
      await page.getByRole("tab", { name: /^Downloads/ }).click();
      const history = await page.evaluate(() =>
        (
          window as unknown as { electronAPI: ElectronAPI }
        ).electronAPI.historyPage("", 0, 25),
      );
      expect(history).toMatchObject({ jobs: [], total: 0 });
      await expect(
        page.getByRole("button", { name: "Open data folder" }),
      ).toHaveCount(0);
      expect(readdirSync(profile)).toContain("jobs.db");
    } finally {
      await app.close();
    }
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});
