import {
  app,
  ipcMain as unsafeIpcMain,
  Menu,
  type IpcMainInvokeEvent,
} from "electron";

app.setName("Fetchlane");
Menu.setApplicationMenu(null);

const profileDirectory = app.commandLine.getSwitchValue("user-data-dir");
if (profileDirectory) app.setPath("userData", profileDirectory);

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
import { desktopPath } from "./core/desktop-path";
import { Manager } from "./services/manager";
import { DEFAULT_NETWORK_OPTIONS } from "./services/manager.types";
import { YtdlpBin } from "./services/ytdlp";
import { JobsDb } from "./services/db";
import { JobLogFiles } from "./services/job-log";
import { findDeno } from "./core/js-runtime";
import { ExtractionPipeline } from "./extract/pipeline";
import { isHistoryRetentionDays } from "./core/preferences.types";
import { registerIpcHandlers } from "./ipc/register";
import { MainWindowController } from "./app/main-window";
import { createJobNotifier, type JobNotifier } from "./app/notifications";
import { startSafeProxy, type SafeProxy } from "./services/safe-proxy";
import { startManagerAfterDependencies } from "./app/startup";
import {
  checkRuntime,
  type RuntimeInfo,
  type ExecutablePaths,
} from "./services/runtime-info";

// Resolved in the background while Electron starts; anything that looks up
// executables waits for it.
const launchPathReady = desktopPath()
  .then((launchPath) => {
    if (launchPath) process.env.PATH = launchPath;
  })
  .catch((error: unknown) => {
    console.error("Failed to read the login shell's PATH:", error);
  });

const isDev = process.env.NODE_ENV === "development";
const DEV_ORIGIN = "http://localhost:1420";
const ASSETS_DIR = path.join(__dirname, "..", "src", "assets");
const APP_ICON_PATH = path.join(ASSETS_DIR, "icon.png");
const MAX_CONCURRENT_LIMIT = 16;
const DEFAULT_MAX_CONCURRENT = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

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
let notifier: JobNotifier | null = null;
let safeProxy: SafeProxy | null = null;
let quitAllowed = false;
let quitInProgress = false;

const mainWindow = new MainWindowController({
  isDev,
  devOrigin: DEV_ORIGIN,
  iconPath: APP_ICON_PATH,
  preloadPath: path.join(__dirname, "preload.js"),
  get db() {
    return db;
  },
  canClose: () => quitAllowed,
  onCloseRequested: () => void requestQuit(),
});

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
  if (channel === "job://state") notifier?.notifyStateChange(data);
}

let persistenceError: string | null = null;
let executablePaths: ExecutablePaths = {};
let choosingExecutable = false;
let runtimeCheck: Promise<RuntimeInfo> | null = null;
function refreshRuntime(): Promise<RuntimeInfo> {
  if (!runtimeCheck) {
    runtimeCheck = launchPathReady
      .then(() => checkRuntime(ytdlp, executablePaths, persistenceError))
      .then(async (info) => {
        await startManagerAfterDependencies({
          dependenciesReady: Promise.resolve(info.ready),
          startManager: () => manager?.setReady(!choosingExecutable),
          showSetup: () => manager?.setReady(false),
        });
        return info;
      })
      .finally(() => {
        runtimeCheck = null;
      });
  }
  return runtimeCheck;
}

async function requestQuit(): Promise<void> {
  if (quitInProgress) return;
  quitInProgress = true;
  try {
    await manager?.cancelUnfinishedAndWait();
    quitAllowed = true;
    app.quit();
  } finally {
    quitInProgress = false;
  }
}

async function startApplication(): Promise<void> {
  if (!(await initializeRuntime())) return;
  const initializedManager = manager;
  if (!initializedManager) return;

  initializedManager.setReady(false);

  notifier = createJobNotifier({
    window: mainWindow,
    manager: () => manager,
    iconPath: APP_ICON_PATH,
  });
  notifier.setEnabled(desktopNotificationsFromSettings());

  registerIpcHandlers(ipcMain, {
    pipeline: extractionPipeline,
    manager: initializedManager,
    db,
    getWindow: () => mainWindow.current,
    setDesktopNotifications: (enabled) => notifier?.setEnabled(enabled),
    runtimeInfo: refreshRuntime,
    async chooseExecutable(id, reset) {
      if (choosingExecutable)
        throw new Error("Finish choosing the current executable first.");
      choosingExecutable = true;
      initializedManager.setReady(false);
      let refreshed: RuntimeInfo;
      try {
        if (runtimeCheck) await runtimeCheck;
        if (
          initializedManager
            .listJobs()
            .some((job) => job.state === "running" || job.state === "pausing")
        ) {
          throw new Error(
            "Pause active downloads before changing executables.",
          );
        }
        const next = { ...executablePaths };
        if (reset) delete next[id];
        else {
          const window = mainWindow.current;
          if (!window) throw new Error("The main window is not available");
          const { dialog } = await import("electron");
          const result = await dialog.showOpenDialog(window, {
            title: `Choose ${id} executable`,
            properties: ["openFile"],
          });
          if (!result.canceled && result.filePaths[0])
            next[id] = result.filePaths[0];
        }
        db?.kvSet("executables", next);
        executablePaths = next;
      } finally {
        if (runtimeCheck) await runtimeCheck;
        choosingExecutable = false;
        refreshed = await refreshRuntime();
      }
      return refreshed;
    },
    restartApp: () => {
      app.relaunch();
      void requestQuit();
    },
  });

  if (!isDev) registerAppProtocol(path.resolve(__dirname, "..", "build"));
  mainWindow.create();

  app.on("activate", () => mainWindow.show());

  await refreshRuntime();
}

function desktopNotificationsFromSettings(): boolean {
  return db?.kvGet<PersistedSettings>("settings")?.desktopNotifications ?? true;
}

async function initializeRuntime(): Promise<boolean> {
  const appDataDir = app.getPath("userData");
  safeProxy = await startSafeProxy(undefined, ({ tag, target, reason }) => {
    const message = `network: connection to ${target} failed (${reason})`;
    if (tag) manager?.recordDiagnostic(tag, message);
    else console.error(`[safe-proxy] ${message}`);
  });
  ytdlp = new YtdlpBin(
    undefined,
    (upstreamProxy, tag) => safeProxy!.urlFor(upstreamProxy, tag),
    () => executablePaths.deno ?? findDeno(),
    () => executablePaths,
    launchPathReady,
  );
  extractionPipeline = new ExtractionPipeline(ytdlp);
  try {
    db = new JobsDb(appDataDir);
  } catch (error) {
    console.error("Failed to open jobs db, history will not persist:", error);
    db = null;
    persistenceError =
      "Fetchlane could not open its database. Settings and download history will not be saved. Check the data folder permissions and available disk space, then restart the app.";
  }

  const storedPaths = db?.kvGet<ExecutablePaths>("executables");
  for (const id of ["ytDlp", "ffmpeg", "deno"] as const) {
    const value = storedPaths?.[id];
    if (
      typeof value === "string" &&
      path.isAbsolute(value) &&
      !value.includes("\0")
    )
      executablePaths[id] = value;
  }
  const persisted = db?.kvGet<PersistedSettings>("settings") ?? null;
  const initialMax =
    typeof persisted?.maxConcurrent === "number" &&
    persisted.maxConcurrent >= 1 &&
    persisted.maxConcurrent <= MAX_CONCURRENT_LIMIT
      ? Math.floor(persisted.maxConcurrent)
      : DEFAULT_MAX_CONCURRENT;
  let logFiles: JobLogFiles | null = null;
  try {
    logFiles = new JobLogFiles(path.join(appDataDir, "logs", "jobs"));
  } catch (error) {
    console.error("Failed to create job log directory:", error);
  }
  manager = new Manager(ytdlp, initialMax, emitManagerEvent, db, logFiles);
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
  void requestQuit();
});

app.on("will-quit", () => {
  db?.close();
  db = null;
  void safeProxy?.close();
  safeProxy = null;
});
