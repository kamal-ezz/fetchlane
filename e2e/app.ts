import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import type { Job } from "../electron/services/manager.types";
import type { ProbeResult } from "../electron/services/ytdlp";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

export interface Fetchlane {
  app: ElectronApplication;
  page: Page;
  downloadsDir: string;
  logsDir: string;
  close(): Promise<void>;
}

// Each test gets its own profile and Downloads folder: pointing
// XDG_CONFIG_HOME at a temp dir moves Electron's userData (history, logs,
// single-instance lock) and, through user-dirs.dirs, the Downloads folder,
// so a test never touches or conflicts with a real Fetchlane install.
export async function launchFetchlane(): Promise<Fetchlane> {
  if (!fs.existsSync(path.join(REPO_ROOT, "electron-dist", "main.js"))) {
    throw new Error("Build the app first: bun run build");
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fetchlane-e2e-"));
  const configDir = path.join(root, "config");
  const downloadsDir = path.join(root, "downloads");
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(downloadsDir, { recursive: true });
  fs.writeFileSync(
    path.join(configDir, "user-dirs.dirs"),
    `XDG_DOWNLOAD_DIR="${downloadsDir}"\n`,
  );

  const launchEnv = { ...process.env };
  delete launchEnv.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: [REPO_ROOT],
    env: {
      ...launchEnv,
      NODE_ENV: "production",
      XDG_CONFIG_HOME: configDir,
      PATH: desktopLikePath(),
    },
  });
  const page = await app.firstWindow();
  const userData = await app.evaluate(({ app }) => app.getPath("userData"));
  return {
    app,
    page,
    downloadsDir,
    logsDir: path.join(userData, "logs", "jobs"),
    async close() {
      await app.close();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

// A desktop launcher does not read shell startup files, so tools installed
// per user (Deno's ~/.deno/bin) are missing from PATH. Drop them here too so
// the app has to find them the way it does for real users.
function desktopLikePath(): string {
  return (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter((entry) => !entry.includes(`${path.sep}.deno${path.sep}`))
    .join(path.delimiter);
}

export class ProbeFailure extends Error {
  constructor(
    readonly url: string,
    readonly details: string,
  ) {
    super(`Probe of ${url} failed: ${details}`);
  }
}

export async function probe(page: Page, url: string): Promise<void> {
  await page.getByLabel("Video URL").fill(url);
  await page.getByRole("button", { name: "Probe", exact: true }).click();
  const download = page.getByRole("button", { name: "Download", exact: true });
  const result = page.getByRole("region", { name: "Probe result" });
  await expect(download.or(result).first()).toBeVisible({ timeout: 90_000 });
  if (!(await download.isVisible())) {
    // textContent includes the collapsed "Technical details" (yt-dlp's error).
    throw new ProbeFailure(url, (await result.textContent()) ?? "");
  }
  await expect(download).toBeEnabled();
}

export async function clickDownload(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Download", exact: true }).click();
}

export function listJobs(page: Page): Promise<Job[]> {
  return page.evaluate(async () => {
    const api = (
      window as unknown as {
        electronAPI: {
          listJobs(): Promise<Job[]>;
          historyPage(
            query: string,
            offset: number,
            limit: number,
          ): Promise<{ jobs: Job[] }>;
        };
      }
    ).electronAPI;
    return [
      ...(await api.listJobs()),
      ...(await api.historyPage("", 0, 25)).jobs,
    ];
  });
}

export function probeInApp(page: Page, url: string): Promise<ProbeResult> {
  return page.evaluate(async (target) => {
    const api = (
      window as unknown as {
        electronAPI: { probeUrl(url: string): Promise<unknown> };
      }
    ).electronAPI;
    const result = (await api.probeUrl(target)) as {
      probe: ProbeResult | null;
    };
    if (!result.probe) throw new Error(`Probe failed for ${target}`);
    return result.probe;
  }, url);
}

export async function waitForFinishedJob(page: Page): Promise<Job> {
  let finished: Job | undefined;
  await expect
    .poll(
      async () => {
        const [job] = await listJobs(page);
        if (job && ["completed", "failed", "cancelled"].includes(job.state)) {
          finished = job;
        }
        return job?.state ?? "not queued";
      },
      { timeout: 4 * 60_000, intervals: [1_000] },
    )
    .toMatch(/completed|failed|cancelled/);
  return finished!;
}

export function jobLog(fetchlane: Fetchlane, job: Job): string {
  const file = path.join(fetchlane.logsDir, `${job.id}.log`);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "(no log)";
}
