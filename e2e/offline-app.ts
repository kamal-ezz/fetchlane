import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { _electron as electron, type Page } from "@playwright/test";
import type { ElectronAPI } from "../electron/preload";
import type { Job } from "../electron/shared/job.types";
import { toolPaths } from "../electron/services/tools";

// resolve() drops the trailing separator so Windows Electron launch arguments
// never end in an escaped quote (\").
const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const electronPath = createRequire(import.meta.url)("electron") as string;

export function cleanElectronEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key !== "ELECTRON_RUN_AS_NODE" && value !== undefined) env[key] = value;
  }
  return { ...env, NODE_ENV: "production" };
}

// Linux runs render offscreen, so tests never open a window over your work.
// Set FETCHLANE_E2E_SHOW=1 to watch them.
// Broken stand-ins keep downloads on hold without the app fetching the real
// tools: Fetchlane only installs tools that are missing.
export function seedBrokenTools(profile: string): void {
  const tools = toolPaths(join(profile, "tools"));
  for (const file of [tools.ytDlp, tools.ffmpeg, tools.ffprobe]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "not a tool");
  }
}

export function windowArgs(): string[] {
  return process.platform === "linux" && process.env.FETCHLANE_E2E_SHOW !== "1"
    ? ["--ozone-platform=headless"]
    : [];
}

export function listJobs(page: Page): Promise<Job[]> {
  return page.evaluate(async () => {
    const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI;
    return [
      ...(await api.listJobs()),
      ...(await api.historyPage("", 0, 25)).jobs,
    ];
  });
}

// Real Electron, preload, IPC and SQLite; no site or media-tool dependency.
export function offlineProfile(corruptDatabase = false, extraPausedJobs = 0) {
  const directory = mkdtempSync(join(tmpdir(), "fetchlane-offline-"));
  const profile = join(directory, "profile");
  const output = join(directory, "downloads");
  mkdirSync(profile);
  mkdirSync(output);
  const seed = join(directory, "seed.cjs");
  writeFileSync(
    seed,
    `
    const { JobsDb } = require(${JSON.stringify(join(REPO_ROOT, "electron-dist/services/db.js"))});
    const db = new JobsDb(${JSON.stringify(profile)});
    for (let i = 0; i < 32 + ${extraPausedJobs}; i++) {
      const state = i >= 32 ? "paused" : i === 0 ? "running" : i === 1 ? "queued" : i === 2 ? "failed" : "completed";
      db.upsert({ id: require("node:crypto").randomUUID(), state, spec: { url: "https://example.com/video-" + i, title: "Fixture " + i, outputDir: ${JSON.stringify(output)}, format: null, outputTemplate: null, extraArgs: [], playlistItems: null }, progress: { downloadedBytes: 10, totalBytes: 100, totalBytesEstimate: null, speedBps: null, etaSeconds: null, percent: 10 }, error: state === "failed" ? "Fixture failure" : null, logTail: [], outputFile: null, queuePosition: state === "queued" ? 0 : null, createdAt: Date.now() - i * 1000, finishedAt: state === "completed" || state === "failed" ? Date.now() - i * 1000 : null });
    }
    db.close();
  `,
  );
  seedBrokenTools(profile);
  execFileSync(electronPath, [seed], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  if (corruptDatabase)
    writeFileSync(join(profile, "jobs.db"), "not a database");
  return {
    output,
    async launch() {
      const app = await electron.launch({
        args: [REPO_ROOT, `--user-data-dir=${profile}`, ...windowArgs()],
        env: cleanElectronEnv(),
      });
      return { app, page: await app.firstWindow() };
    },
    dispose() {
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
