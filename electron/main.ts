import { redactDiagnostics } from "./shared/diagnostics";
import {
  app,
  ipcMain as unsafeIpcMain,
  Menu,
  type IpcMainInvokeEvent,
  type WebFrameMain,
} from "electron";
import * as path from "path";
import { profileDirectory } from "./app/profile";

// The build emits CommonJS, where imports run in the order written. These
// calls must happen before the modules imported below load, and
// registerAppSchemeAsPrivileged before the app is ready, so the imports are
// split around them on purpose.
app.setName("Fetchlane");
Menu.setApplicationMenu(null);

app.setPath(
  "userData",
  profileDirectory(
    app.commandLine.getSwitchValue("user-data-dir"),
    app.getPath("userData"),
    app.getPath("home"),
  ),
);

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
import { Manager } from "./services/manager";
import { DEFAULT_NETWORK_OPTIONS } from "./shared/job.types";
import { YtdlpBin } from "./services/ytdlp";
import { JobsDb } from "./services/db";
import { JobLogFiles } from "./services/job-log";
import { ExtractionPipeline } from "./extract/pipeline";
import {
  DEFAULT_MAX_CONCURRENT,
  MAX_CONCURRENT_LIMIT,
  isHistoryRetentionDays,
  retentionCutoffMs,
  type Preferences,
} from "./shared/preferences.types";
import { registerIpcHandlers } from "./ipc/register";
import { MainWindowController } from "./app/main-window";
import { createJobNotifier, type JobNotifier } from "./app/notifications";
import { startSafeProxy, type SafeProxy } from "./services/safe-proxy";
import { routeProbesThrough } from "./services/probe-http";
import { BackgroundController } from "./app/background";
import { toolPaths } from "./services/tools";
import { ToolManager } from "./services/tool-manager";
import type { EmitEvent, EventChannels } from "./shared/ipc";

const isDev = process.env.NODE_ENV === "development";

// In development closing the window quits, so a restart never leaves an old
// copy running in the tray or the Dock.
function keepsRunningInBackground(backgroundMode = true): boolean {
  return !isDev && backgroundMode;
}
const DEV_ORIGIN = "http://localhost:1420";
const ASSETS_DIR = path.join(__dirname, "..", "src", "assets");
const APP_ICON_PATH = path.join(ASSETS_DIR, "icon.png");

let manager: Manager | null = null;
let ytdlp: YtdlpBin;
let extractionPipeline: ExtractionPipeline;
let db: JobsDb | null = null;
let notifier: JobNotifier | null = null;
let safeProxy: SafeProxy | null = null;
let quitAllowed = false;
let quitInProgress = false;
let background: BackgroundController | null = null;
let quitGuardFrame: WebFrameMain | null = null;
let quitGuardId = 0;
let quitGuardReply: ((id: number, allow: boolean) => void) | null = null;

const mainWindow = new MainWindowController({
  isDev,
  devOrigin: DEV_ORIGIN,
  iconPath: APP_ICON_PATH,
  preloadPath: path.join(__dirname, "preload.js"),
  get db() {
    return db;
  },
  canClose: () => quitAllowed,
  // Like Slack: closing the window leaves Fetchlane running in the tray (or
  // the Dock on macOS) so downloads carry on; quitting is explicit.
  onCloseRequested: () => {
    const keepRunning =
      background?.enabled ||
      (process.platform === "darwin" && keepsRunningInBackground());
    if (!keepRunning || quitInProgress) {
      void requestQuit();
      return;
    }
    mainWindow.current?.hide();
    showStillRunningHint();
  },
  onQuitRequested: () => void requestQuit(),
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

const emitManagerEvent: EmitEvent = (channel, data) => {
  mainWindow.emit(channel, data);
  if (channel === "job://state" || channel === "job://added")
    background?.refresh();
  if (channel !== "job://state") return;
  const event = data as EventChannels["job://state"];
  if (!event.incognito) notifier?.notifyStateChange(event);
};

let persistenceError: string | null = null;
let toolManager: ToolManager;

function prepareRendererToQuit(): Promise<boolean> {
  const contents = mainWindow.current?.webContents;
  if (
    !contents ||
    !quitGuardFrame ||
    !mainWindow.isTrustedFrame(quitGuardFrame)
  )
    return Promise.resolve(true);

  let resolve!: (allow: boolean) => void;
  const answer = new Promise<boolean>((done) => {
    resolve = done;
  });
  const id = ++quitGuardId;
  const rendererGone = () => finish(true);
  const finish = (allow: boolean) => {
    clearTimeout(timeout);
    contents.removeListener("render-process-gone", rendererGone);
    contents.removeListener("destroyed", rendererGone);
    quitGuardReply = null;
    resolve(allow);
  };
  const timeout = setTimeout(() => finish(false), 10_000);
  contents.once("render-process-gone", rendererGone);
  contents.once("destroyed", rendererGone);
  quitGuardReply = (responseId, allow) => {
    if (responseId === id) finish(allow);
  };
  contents.send("window://prepare-quit", id);
  return answer;
}

async function requestQuit(relaunch = false): Promise<void> {
  if (quitInProgress) return;
  quitInProgress = true;
  try {
    if (!(await prepareRendererToQuit())) {
      mainWindow.show();
      return;
    }
    await manager?.suspendForShutdown();
    if (relaunch) app.relaunch();
    quitAllowed = true;
    app.quit();
  } finally {
    quitInProgress = false;
  }
}

async function startApplication(): Promise<void> {
  const initializedManager = await initializeRuntime();

  initializedManager.setReady(false);

  notifier = createJobNotifier({
    window: mainWindow,
    manager: () => manager,
    iconPath: APP_ICON_PATH,
  });
  notifier.setEnabled(desktopNotificationsFromSettings());

  background = new BackgroundController({
    manager: initializedManager,
    iconPath: APP_ICON_PATH,
    show: () => mainWindow.show(),
    quit: () => void requestQuit(),
  });

  registerIpcHandlers(ipcMain, {
    pipeline: extractionPipeline,
    manager: initializedManager,
    db,
    getWindow: () => mainWindow.current,
    setQuitGuardReady: (event) => {
      quitGuardFrame = event.senderFrame;
    },
    completeQuitGuard: (id, allow) => quitGuardReply?.(id, allow),
    setDesktopNotifications: (enabled) => notifier?.setEnabled(enabled),
    runtimeInfo: () => toolManager.current(),
    withTools: (task) => {
      if (quitInProgress) throw new Error("Fetchlane is quitting.");
      return toolManager.withTools(task);
    },
    applyBackgroundSettings: (settings) =>
      background?.configure(
        keepsRunningInBackground(settings.backgroundMode),
        settings.preventSleep ?? true,
      ),
    checkDependencyUpdate: () => toolManager.checkForUpdate(),
    updateDependency: () => toolManager.update(),
    repairTools: () => toolManager.repair(),
    restartApp: () => {
      void requestQuit(true);
    },
  });

  if (!isDev) registerAppProtocol(path.resolve(__dirname, "..", "build"));
  const toolStartup = toolManager.start();
  mainWindow.create();
  const preferences = db?.kvGet<Partial<Preferences>>("settings");
  background.configure(
    keepsRunningInBackground(preferences?.backgroundMode),
    preferences?.preventSleep ?? true,
  );

  app.on("activate", () => mainWindow.show());

  await toolStartup;
}

// The first time the window hides, say where Fetchlane went.
function showStillRunningHint(): void {
  if (!db || db.kvGet<boolean>("stillRunningHintShown")) return;
  db.kvSet("stillRunningHintShown", true);
  notifier?.notify(
    "Fetchlane is still running",
    process.platform === "darwin"
      ? "Downloads continue in the background. Click Fetchlane in the Dock to open it, or press ⌘Q to quit."
      : "Downloads continue in the background. Open it from the tray icon, or press Ctrl+Q to quit.",
  );
}

function configuredProxy(): string {
  return manager?.networkOptions.proxy ?? "";
}

function desktopNotificationsFromSettings(): boolean {
  return (
    db?.kvGet<Partial<Preferences>>("settings")?.desktopNotifications ?? true
  );
}

async function initializeRuntime(): Promise<Manager> {
  const appDataDir = app.getPath("userData");
  safeProxy = await startSafeProxy(undefined, ({ tag, target, reason }) => {
    const message = `network: connection to ${target} failed (${reason})`;
    if (!tag) {
      console.error(`[safe-proxy] ${redactDiagnostics(message)}`);
      return;
    }
    manager?.recordDiagnostic(tag, message);
  });
  const tools = toolPaths(path.join(appDataDir, "tools"));
  ytdlp = new YtdlpBin(
    tools,
    undefined,
    (upstreamProxy, tag) => safeProxy!.urlFor(upstreamProxy, tag),
    configuredProxy,
    () => db?.kvGet<Partial<Preferences>>("settings")?.cookiesBrowser ?? "",
  );
  routeProbesThrough(() => {
    const proxy = configuredProxy();
    return proxy ? safeProxy!.urlFor(proxy) : "";
  });
  extractionPipeline = new ExtractionPipeline(ytdlp);
  toolManager = new ToolManager({
    paths: tools,
    ytdlp,
    downloads: () => manager,
    publish: (info) => mainWindow.emit("runtime://info", info),
    persistenceError: () => persistenceError,
    notify: (title, body) => notifier?.notify(title, body),
    lastUpdateCheck: {
      get: () => db?.kvGet<number>("ytdlpUpdateCheckedAt") ?? null,
      set: (at) => db?.kvSet("ytdlpUpdateCheckedAt", at),
    },
  });
  try {
    db = new JobsDb(appDataDir);
  } catch (error) {
    console.error("Failed to open jobs db, history will not persist:", error);
    db = null;
    persistenceError =
      "Fetchlane could not open its database. Settings and download history will not be saved. Check the data folder permissions and available disk space, then restart the app.";
  }

  const persisted = db?.kvGet<Partial<Preferences>>("settings") ?? null;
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
  manager = new Manager(
    ytdlp,
    initialMax,
    emitManagerEvent,
    db,
    logFiles,
    extractionPipeline,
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
    await manager
      .pruneTerminalHistory(retentionCutoffMs(persisted.historyRetentionDays))
      .catch((error: unknown) =>
        console.error("Could not finish pruning download history:", error),
      );
  }
  return manager;
}

app.whenReady().then(() => {
  if (hasSingleInstanceLock) return startApplication();
});

app.on("second-instance", () => mainWindow.show());

app.on("window-all-closed", () => {
  if (process.platform !== "darwin" && !background?.enabled) app.quit();
});

app.on("before-quit", (event) => {
  if (quitAllowed || !manager) {
    quitAllowed = true;
    return;
  }
  event.preventDefault();
  void requestQuit();
});

app.on("will-quit", () => {
  toolManager?.stop();
  background?.dispose();
  db?.close();
  db = null;
  void safeProxy?.close();
  safeProxy = null;
});
