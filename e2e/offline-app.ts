import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));
const electronPath = createRequire(import.meta.url)("electron") as string;

// Real Electron, preload, IPC and SQLite; no site or media-tool dependency.
export function offlineProfile(corruptDatabase = false) {
  const directory = mkdtempSync(join(tmpdir(), "fetchlane-offline-"));
  const profile = join(directory, "profile");
  const output = join(directory, "downloads");
  mkdirSync(profile);
  mkdirSync(output);
  const seed = join(directory, "seed.cjs");
  writeFileSync(
    seed,
    `
    const { JobsDb } = require(${JSON.stringify(join(root, "electron-dist/services/db.js"))});
    const db = new JobsDb(${JSON.stringify(profile)});
    db.kvSet("executables", { ytDlp: ${JSON.stringify(join(profile, "missing-ytdlp"))}, ffmpeg: ${JSON.stringify(join(profile, "missing-ffmpeg"))}, deno: ${JSON.stringify(join(profile, "missing-deno"))} });
    for (let i = 0; i < 32; i++) {
      const state = i === 0 ? "running" : i === 1 ? "queued" : i === 2 ? "failed" : "completed";
      db.upsert({ id: require("node:crypto").randomUUID(), state, spec: { url: "https://example.com/video-" + i, title: "Fixture " + i, outputDir: ${JSON.stringify(output)}, format: null, outputTemplate: null, presetId: null, extraArgs: [], playlistItems: null }, progress: { downloadedBytes: 10, totalBytes: 100, totalBytesEstimate: null, speedBps: null, etaSeconds: null, percent: 10 }, error: state === "failed" ? "Fixture failure" : null, logTail: [], outputFile: null, queuePosition: state === "queued" ? 0 : null, createdAt: Date.now() - i * 1000, finishedAt: state === "completed" || state === "failed" ? Date.now() - i * 1000 : null });
    }
    db.close();
  `,
  );
  execFileSync(electronPath, [seed], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  if (corruptDatabase)
    writeFileSync(join(profile, "jobs.db"), "not a database");
  return {
    output,
    async launch() {
      const launchEnv: NodeJS.ProcessEnv = {
        ...process.env,
        NODE_ENV: "production",
      };
      delete launchEnv.ELECTRON_RUN_AS_NODE;
      const app = await electron.launch({
        args: [root, `--user-data-dir=${profile}`],
        env: Object.fromEntries(
          Object.entries(launchEnv).filter(
            (entry): entry is [string, string] => entry[1] !== undefined,
          ),
        ),
      });
      return { app, page: await app.firstWindow() };
    },
    dispose() {
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
