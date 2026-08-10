import {
  app,
  dialog,
  ipcMain as unsafeIpcMain,
  type IpcMainInvokeEvent,
} from "electron";

app.setName("Fetchlane");

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

import {
  registerAppProtocol,
  registerAppSchemeAsPrivileged,
} from "./app/protocol";

registerAppSchemeAsPrivileged();

if (process.platform === "linux") {
  app.commandLine.appendSwitch("gtk-version", "3");
  app.disableHardwareAcceleration();
}
import * as path from "path";
import { Manager } from "./services/manager";
import { DEFAULT_NETWORK_OPTIONS } from "./services/manager.types";
import { purgeStaleCookieDirectories, YtdlpBin } from "./services/ytdlp";
import { JobsDb } from "./services/db";
import { checkFfmpegDependency } from "./core/dependencies";
import { createProbePipeline } from "./extract/create-pipeline";
import { hydrateBrowserSession } from "./extract/backends/browser";
import type { ExtractionPipeline } from "./extract/pipeline";
import { isHistoryRetentionDays } from "./core/preferences.types";
import { registerIpcHandlers } from "./ipc/register";
import { MainWindowController } from "./app/main-window";
import { createTrayController, type TrayController } from "./app/tray";
import { createJobNotifier, type JobNotifier } from "./app/notifications";
import {
  clearBuiltinBrowserData,
  getBuiltinBrowserRequestSession,
  getBuiltinBrowserSession,
  setBuiltinBrowserProxy,
} from "./services/builtin-browser-session";
import { BuiltinBrowserController } from "./app/builtin-browser";
import { startSafeProxy, type SafeProxy } from "./services/safe-proxy";

const isDev = process.env.NODE_ENV === "development";
const DEV_ORIGIN = "http://localhost:1420";
const ASSETS_DIR = path.join(__dirname, "..", "src", "assets");
const APP_ICON_PATH = path.join(ASSETS_DIR, "icon.png");
const TRAY_DOWNLOADING_ICON_PATH = path.join(
  ASSETS_DIR,
  "icons",
  "download.png",
);
const MAX_CONCURRENT_LIMIT = 16;
const DEFAULT_MAX_CONCURRENT = 2;
const DAY_MS = 24 * 60 * 60 * 1000;
// Resumable data for a failed download outlives its usefulness long before the
// history record does, so it is reclaimed on its own schedule.
const FAILED_DOWNLOAD_RETENTION_DAYS = 30;
const STALE_DATA_SWEEP_MS = DAY_MS;

interface PersistedSettings {
  outputDir?: string;
  maxConcurrent?: number;
  rateLimit?: string;
  retries?: number;
  concurrentFragments?: number;
  proxy?: string;
  desktopNotifications?: boolean;
  historyRetentionDays?: number;
}

let manager: Manager | null = null;
let ytdlp: YtdlpBin;
let extractionPipeline: ExtractionPipeline;
let db: JobsDb | null = null;
let tray: TrayController | null = null;
let notifier: JobNotifier | null = null;
let safeProxy: SafeProxy | null = null;
let staleDataTimer: ReturnType<typeof setInterval> | null = null;
let quitAllowed = false;
let quitCheckInProgress = false;

const mainWindow = new MainWindowController({
  isDev,
  devOrigin: DEV_ORIGIN,
  iconPath: APP_ICON_PATH,
  preloadPath: path.join(__dirname, "preload.js"),
  get db() {
    return db;
  },
  shouldHideOnClose: () => !quitAllowed,
});
const builtinBrowser = new BuiltinBrowserController(APP_ICON_PATH);

const ipcMain = {
  handle(
    channel: string,
    listener: Parameters<typeof unsafeIpcMain.handle>[1],
  ): void {
    unsafeIpcMain.handle(channel, (event: IpcMainInvokeEvent, ...args) => {
      if (
        !mainWindow.isTrustedSender(event.sender) ||
        !mainWindow.isTrustedFrame(event.senderFrame)
      ) {
        throw new Error("IPC request rejected: untrusted renderer");
      }
      return listener(event, ...args);
    });
  },
};

function emitManagerEvent(channel: string, data: unknown) {
  mainWindow.emit(channel, data);
  if (channel !== "job://state") return;
  tray?.scheduleRefresh();
  notifier?.notifyStateChange(data);
}

function friendlyError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

async function verifyRequiredDependencies(): Promise<boolean> {
  const [ytResult, ffmpeg] = await Promise.all([
    ytdlp.ensure().then(
      () => null,
      (error: unknown) => friendlyError(error),
    ),
    checkFfmpegDependency(),
  ]);
  const problems = [
    ytResult,
    ffmpeg.status === "ready"
      ? null
      : `${ffmpeg.message} ${ffmpeg.installationGuidance}`,
  ].filter((problem): problem is string => Boolean(problem));

  if (problems.length === 0) return true;
  dialog.showErrorBox(
    "Fetchlane cannot start",
    [
      "Fetchlane requires system-installed yt-dlp and FFmpeg on PATH.",
      ...problems.map((problem) => `• ${problem}`),
      "Install the missing dependency, ensure it is on PATH, then restart Fetchlane.",
    ].join("\n\n"),
  );
  return false;
}

async function requestQuitWithDownloadCheck(): Promise<void> {
  if (quitCheckInProgress) return;
  quitCheckInProgress = true;
  try {
    const count = manager?.unfinishedCount() ?? 0;
    if (count > 0) {
      const options = {
        type: "warning" as const,
        buttons: ["Keep app open", "Cancel downloads and quit"],
        defaultId: 0,
        cancelId: 0,
        message: "Cancel active downloads and quit?",
        detail:
          `${count} download${count === 1 ? " is" : "s are"} still active or queued. ` +
          "You can keep Fetchlane running in the background, or quit and cancel them.",
      };
      const window = mainWindow.current;
      const result = window
        ? await dialog.showMessageBox(window, options)
        : await dialog.showMessageBox(options);
      if (result.response !== 1) return;
      await manager?.cancelUnfinishedAndWait();
    }
    quitAllowed = true;
    app.quit();
  } finally {
    quitCheckInProgress = false;
  }
}

async function startApplication(): Promise<void> {
  if (!(await initializeRuntime())) return;
  if (!manager) return;

  notifier = createJobNotifier({
    window: mainWindow,
    manager: () => manager,
    iconPath: APP_ICON_PATH,
  });
  notifier.setEnabled(desktopNotificationsFromSettings());

  tray = createTrayController({
    window: mainWindow,
    manager: () => manager,
    idleIconPath: APP_ICON_PATH,
    downloadingIconPath: TRAY_DOWNLOADING_ICON_PATH,
    onQuit: () => void requestQuitWithDownloadCheck(),
  });

  registerIpcHandlers(ipcMain, {
    pipeline: extractionPipeline,
    manager,
    db,
    getWindow: () => mainWindow.current,
    openBuiltinBrowser: (url) => builtinBrowser.open(url),
    clearBuiltinBrowserData: async () => {
      builtinBrowser.close();
      await clearBuiltinBrowserData();
    },
    setDesktopNotifications: (enabled) => notifier?.setEnabled(enabled),
  });

  if (!isDev) registerAppProtocol(path.resolve(__dirname, "..", "build"));
  mainWindow.create();
  tray.create();

  app.on("activate", () => mainWindow.show());
}

function desktopNotificationsFromSettings(): boolean {
  return db?.kvGet<PersistedSettings>("settings")?.desktopNotifications ?? true;
}

async function initializeRuntime(): Promise<boolean> {
  const appDataDir = app.getPath("userData");
  purgeStaleCookieDirectories();
  safeProxy = await startSafeProxy();
  await setBuiltinBrowserProxy(safeProxy.url);
  const browserSession = getBuiltinBrowserSession();
  const cookiesForUrl = (url: string) => browserSession.cookies.get({ url });
  ytdlp = new YtdlpBin(undefined, cookiesForUrl, (upstreamProxy) =>
    safeProxy!.urlFor(upstreamProxy),
  );
  if (!(await verifyRequiredDependencies())) {
    app.quit();
    return false;
  }
  extractionPipeline = createProbePipeline({
    ytdlp,
    cookieProvider: cookiesForUrl,
  });
  try {
    db = new JobsDb(appDataDir);
  } catch (error) {
    console.error("Failed to open jobs db, history will not persist:", error);
    db = null;
  }

  const persisted = db?.kvGet<PersistedSettings>("settings") ?? null;
  const initialMax =
    typeof persisted?.maxConcurrent === "number" &&
    persisted.maxConcurrent >= 1 &&
    persisted.maxConcurrent <= MAX_CONCURRENT_LIMIT
      ? Math.floor(persisted.maxConcurrent)
      : DEFAULT_MAX_CONCURRENT;
  manager = new Manager(
    ytdlp,
    initialMax,
    emitManagerEvent,
    db,
    getBuiltinBrowserRequestSession(hydrateBrowserSession),
  );
  manager.setNetworkOptions({
    rateLimit: persisted?.rateLimit ?? DEFAULT_NETWORK_OPTIONS.rateLimit,
    retries: persisted?.retries ?? DEFAULT_NETWORK_OPTIONS.retries,
    concurrentFragments:
      persisted?.concurrentFragments ??
      DEFAULT_NETWORK_OPTIONS.concurrentFragments,
    proxy: persisted?.proxy ?? DEFAULT_NETWORK_OPTIONS.proxy,
  });
  if (
    isHistoryRetentionDays(persisted?.historyRetentionDays) &&
    persisted.historyRetentionDays > 0
  ) {
    manager.pruneTerminalHistory(
      Date.now() - persisted.historyRetentionDays * DAY_MS,
    );
  }
  const pruneStaleDownloadData = () =>
    manager?.pruneStaleDownloadData(
      Date.now() - FAILED_DOWNLOAD_RETENTION_DAYS * DAY_MS,
    );
  await pruneStaleDownloadData();
  // A long-running window would otherwise never reclaim anything.
  staleDataTimer = setInterval(() => {
    void pruneStaleDownloadData();
  }, STALE_DATA_SWEEP_MS);
  staleDataTimer.unref();
  manager.start();
  return true;
}

app.whenReady().then(() => {
  if (hasSingleInstanceLock) return startApplication();
});

app.on("second-instance", () => mainWindow.show());

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", (event) => {
  if (quitAllowed || !manager || manager.unfinishedCount() === 0) {
    quitAllowed = true;
    return;
  }
  event.preventDefault();
  void requestQuitWithDownloadCheck();
});

app.on("will-quit", () => {
  builtinBrowser.close();
  if (staleDataTimer) clearInterval(staleDataTimer);
  staleDataTimer = null;
  tray?.destroy();
  tray = null;
  db?.close();
  db = null;
  ytdlp?.dispose();
  void safeProxy?.close();
  safeProxy = null;
});
