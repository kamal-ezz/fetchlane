import {
  app,
  BrowserWindow,
  ipcMain as unsafeIpcMain,
  dialog,
  Menu,
  nativeImage,
  screen,
  shell,
  protocol,
  net,
  Tray,
  Notification,
} from "electron";

app.setName("Fetchlane");

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: { secure: true, standard: true, supportFetchAPI: true },
  },
]);

if (process.platform === "linux") {
  app.commandLine.appendSwitch("gtk-version", "3");
  app.disableHardwareAcceleration();
}
import * as path from "path";
import { promises as fs } from "fs";
import { pathToFileURL } from "url";
import { DEFAULT_NETWORK_OPTIONS, Manager } from "./services/manager";
import { YtdlpBin, YtdlpStatus } from "./services/ytdlp";
import { JobsDb } from "./services/db";
import { checkFfmpegDependency } from "./core/dependencies";
import { notificationForJob } from "./core/desktop";
import { createProbePipeline } from "./extract/create-pipeline";
import type { ExtractionPipeline } from "./extract/pipeline";
import {
  isPathInside,
  isTrustedRendererUrl,
  resolveAppProtocolPath,
} from "./core/security";
import {
  asBrowser,
} from "./core/validation/primitives";
import { registerIpcHandlers } from "./ipc/register";

const isDev = process.env.NODE_ENV === "development";
const DEV_ORIGIN = "http://localhost:1420";
const APP_ICON_PATH = path.join(__dirname, "..", "src", "assets", "icon.png");
const TRAY_DOWNLOADING_ICON_PATH = path.join(
  __dirname,
  "..",
  "src",
  "assets",
  "icons",
  "download.svg",
);

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let manager: Manager;
let ytdlp: YtdlpBin;
let extractionPipeline: ExtractionPipeline;
let db: JobsDb | null = null;
let quitAllowed = false;
let quitCheckInProgress = false;
let desktopNotificationsEnabled = true;
let ytdlpStatus: YtdlpStatus = {
  info: null,
  phase: "idle",
  latestKnown: null,
  updateAvailable: false,
  updateSupported: false,
  message: "Loading yt-dlp status…",
  error: null,
  checkedAt: null,
};

interface WindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized?: boolean;
}

interface PersistedSettings {
  outputDir?: string;
  maxConcurrent?: number;
  cookiesFromBrowser?: string | null;
  rateLimit?: string;
  retries?: number;
  concurrentFragments?: number;
  proxy?: string;
  desktopNotifications?: boolean;
  historyRetentionDays?: number;
}

function isTrustedIpcSender(event: Electron.IpcMainInvokeEvent): boolean {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (event.sender !== mainWindow.webContents) return false;

  const frame = event.senderFrame;
  return (
    !!frame &&
    !frame.isDestroyed() &&
    frame === mainWindow.webContents.mainFrame &&
    isTrustedRendererUrl(frame.url, isDev ? DEV_ORIGIN : null)
  );
}

const ipcMain = {
  handle(
    channel: string,
    listener: Parameters<typeof unsafeIpcMain.handle>[1],
  ): void {
    unsafeIpcMain.handle(channel, (event, ...args) => {
      if (!isTrustedIpcSender(event)) {
        throw new Error("IPC request rejected: untrusted renderer");
      }
      return listener(event, ...args);
    });
  },
};

function denySessionPermissions(targetSession: Electron.Session): void {
  targetSession.setPermissionCheckHandler(() => false);
  targetSession.setPermissionRequestHandler(
    (_contents, _permission, callback) => {
      callback(false);
    },
  );
  targetSession.setDevicePermissionHandler(() => false);
}

function appNotFoundResponse(): Response {
  return new Response("Not found", {
    status: 404,
    headers: {
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'",
      "content-type": "text/plain; charset=utf-8",
      "x-content-type-options": "nosniff",
    },
  });
}

function boundsOnScreen(x: number, y: number, w: number, h: number): boolean {
  for (const d of screen.getAllDisplays()) {
    const wa = d.workArea;
    const ix = Math.max(x, wa.x);
    const iy = Math.max(y, wa.y);
    const iw = Math.min(x + w, wa.x + wa.width) - ix;
    const ih = Math.min(y + h, wa.y + wa.height) - iy;
    if (iw > 80 && ih > 80) return true;
  }
  return false;
}

function createWindow() {
  const stored = db?.kvGet<WindowState>("window") ?? null;
  let x = stored?.x;
  let y = stored?.y;
  const width = stored?.width ?? 1100;
  const height = stored?.height ?? 750;
  if (
    x !== undefined &&
    y !== undefined &&
    !boundsOnScreen(x, y, width, height)
  ) {
    x = undefined;
    y = undefined;
  }
  const isMac = process.platform === "darwin";
  mainWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    title: "Fetchlane",
    icon: APP_ICON_PATH,
    frame: false,
    titleBarStyle: isMac ? "hiddenInset" : "hidden",
    trafficLightPosition: isMac ? { x: 14, y: 14 } : undefined,
    backgroundColor: "#1a1a1d",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      webSecurity: true,
    },
  });
  if (stored?.maximized) mainWindow.maximize();

  const contents = mainWindow.webContents;
  denySessionPermissions(contents.session);
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.on("will-navigate", (event) => {
    if (!isTrustedRendererUrl(event.url, isDev ? DEV_ORIGIN : null)) {
      event.preventDefault();
    }
  });
  contents.on("will-redirect", (event) => {
    if (
      event.isMainFrame &&
      !isTrustedRendererUrl(event.url, isDev ? DEV_ORIGIN : null)
    ) {
      event.preventDefault();
    }
  });

  let persistTimer: NodeJS.Timeout | null = null;
  const flushBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const isMax = mainWindow.isMaximized();
    const b = isMax ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    db?.kvSet("window", {
      width: b.width,
      height: b.height,
      x: b.x,
      y: b.y,
      maximized: isMax,
    } satisfies WindowState);
  };
  const persistBounds = () => {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(flushBounds, 400);
  };
  mainWindow.on("resize", persistBounds);
  mainWindow.on("move", persistBounds);
  mainWindow.on("maximize", persistBounds);
  mainWindow.on("unmaximize", persistBounds);
  mainWindow.on("maximize", () => safeEmit("window://maximized", true));
  mainWindow.on("unmaximize", () => safeEmit("window://maximized", false));
  mainWindow.on("close", (event) => {
    if (persistTimer) clearTimeout(persistTimer);
    flushBounds();
    if (!quitAllowed) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  if (isDev) {
    let retries = 0;
    const tryLoad = () => mainWindow?.loadURL(DEV_ORIGIN).catch(() => {});
    mainWindow.webContents.on("did-fail-load", (_e, code) => {
      if (code === -102 && retries++ < 30) {
        setTimeout(tryLoad, 1000);
      }
    });
    tryLoad();
  } else {
    mainWindow.loadURL("app://localhost/");
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function safeEmit(channel: string, data: unknown) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, data);
  }
}

function emitManagerEvent(channel: string, data: unknown) {
  safeEmit(channel, data);
  if (channel === "job://state") updateTrayMenu();
  if (
    channel !== "job://state" ||
    !desktopNotificationsEnabled ||
    !Notification.isSupported() ||
    !data ||
    typeof data !== "object"
  ) {
    return;
  }
  const event = data as { id?: unknown; state?: unknown };
  if (typeof event.id !== "string") return;
  if (event.state !== "completed" && event.state !== "failed") return;
  const job = manager
    ?.listJobs()
    .find((candidate) => candidate.id === event.id);
  if (!job) return;
  const content = notificationForJob(job);
  if (!content) return;
  const notification = new Notification({
    title: content.title,
    body: content.body.slice(0, 300),
    icon: APP_ICON_PATH,
  });
  notification.on("click", showMainWindow);
  notification.show();
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  if (tray) return;
  tray = new Tray(trayImage(APP_ICON_PATH));
  tray.on("click", showMainWindow);
  updateTrayMenu();
}

function trayImage(source: string) {
  return nativeImage.createFromPath(source).resize({ width: 18, height: 18 });
}

function updateTrayMenu() {
  if (!tray) return;
  const currentJobs = manager?.listJobs() ?? [];
  const downloading = currentJobs.filter(
    (job) => job.state === "running" || job.state === "pausing",
  ).length;
  const pausable = currentJobs.filter(
    (job) => job.state === "running" || job.state === "queued",
  ).length;
  const paused = currentJobs.filter((job) => job.state === "paused").length;
  const status =
    pausable || paused
      ? `${pausable} active · ${paused} paused`
      : "No active downloads";

  tray.setImage(
    trayImage(downloading > 0 ? TRAY_DOWNLOADING_ICON_PATH : APP_ICON_PATH),
  );
  tray.setToolTip(
    downloading > 0
      ? `Fetchlane — downloading ${downloading} item${downloading === 1 ? "" : "s"}`
      : "Fetchlane",
  );
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Show Fetchlane", click: showMainWindow },
      { label: status, enabled: false },
      { type: "separator" },
      {
        label: "Pause all downloads",
        enabled: pausable > 0,
        click: () => manager?.pauseAll(),
      },
      {
        label: "Resume paused downloads",
        enabled: paused > 0,
        click: () => {
          for (const job of manager?.listJobs() ?? []) {
            if (job.state === "paused") manager.resume(job.id);
          }
        },
      },
      {
        label: "Open System Downloads Folder",
        click: () => void shell.openPath(app.getPath("downloads")),
      },
      { type: "separator" },
      {
        label: "Quit",
        click: () => void requestQuitWithDownloadCheck(),
      },
    ]),
  );
}

function setYtdlpStatus(
  patch: Partial<YtdlpStatus> | ((prev: YtdlpStatus) => YtdlpStatus),
): YtdlpStatus {
  ytdlpStatus =
    typeof patch === "function"
      ? patch(ytdlpStatus)
      : { ...ytdlpStatus, ...patch };
  safeEmit("ytdlp://status", ytdlpStatus);
  return ytdlpStatus;
}

function friendlyError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

async function withYtdlpErrorStatus(
  failureMessage: string,
  fn: () => Promise<YtdlpStatus>,
): Promise<YtdlpStatus> {
  try {
    return await fn();
  } catch (error) {
    return setYtdlpStatus((prev) => ({
      ...prev,
      phase: "error",
      error: friendlyError(error),
      message: failureMessage,
      checkedAt: Date.now(),
    }));
  }
}

async function loadYtdlpStatus(): Promise<YtdlpStatus> {
  return withYtdlpErrorStatus(
    "Fetchlane could not read the current yt-dlp version.",
    async () => setYtdlpStatus(await ytdlp.getStatus()),
  );
}

async function verifyRequiredDependencies(): Promise<boolean> {
  const [ytResult, ffmpeg] = await Promise.all([
    ytdlp.getStatus().then(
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
      const result =
        mainWindow && !mainWindow.isDestroyed()
          ? await dialog.showMessageBox(mainWindow, options)
          : await dialog.showMessageBox(options);
      if (result.response !== 1) return;
      await manager.cancelUnfinishedAndWait();
    }
    quitAllowed = true;
    app.quit();
  } finally {
    quitCheckInProgress = false;
  }
}

async function startApplication(): Promise<void> {
  if (!(await initializeRuntime())) return;
  registerIpcHandlers(ipcMain, {
    pipeline: extractionPipeline,
    manager,
    ytdlp,
    db,
    getWindow: () => mainWindow,
    getYtdlpStatus: () => ytdlpStatus,
    setDesktopNotifications: (enabled) => {
      desktopNotificationsEnabled = enabled;
    },
  });
  registerAppProtocol();
  createWindow();
  createTray();
  registerApplicationActivation();
}

async function initializeRuntime(): Promise<boolean> {
  const appDataDir = app.getPath("userData");
  ytdlp = new YtdlpBin();
  if (!(await verifyRequiredDependencies())) {
    app.quit();
    return false;
  }
  extractionPipeline = createProbePipeline({
    ytdlp,
  });
  try {
    db = new JobsDb(appDataDir);
  } catch (e) {
    console.error("Failed to open jobs db, history will not persist:", e);
    db = null;
  }
  const persisted = db?.kvGet<PersistedSettings>("settings") ?? null;
  desktopNotificationsEnabled = persisted?.desktopNotifications ?? true;
  const initialMax =
    typeof persisted?.maxConcurrent === "number" &&
    persisted.maxConcurrent >= 1 &&
    persisted.maxConcurrent <= 16
      ? Math.floor(persisted.maxConcurrent)
      : 2;
  if (persisted?.cookiesFromBrowser) {
    try {
      ytdlp.setCookiesFromBrowser(asBrowser(persisted.cookiesFromBrowser));
    } catch (error) {
      console.error("Ignoring invalid persisted cookiesFromBrowser:", error);
    }
  }
  manager = new Manager(ytdlp, initialMax, emitManagerEvent, db);
  manager.setNetworkOptions({
    rateLimit: persisted?.rateLimit ?? DEFAULT_NETWORK_OPTIONS.rateLimit,
    retries: persisted?.retries ?? DEFAULT_NETWORK_OPTIONS.retries,
    concurrentFragments:
      persisted?.concurrentFragments ??
      DEFAULT_NETWORK_OPTIONS.concurrentFragments,
    proxy: persisted?.proxy ?? DEFAULT_NETWORK_OPTIONS.proxy,
  });
  if (
    persisted?.historyRetentionDays === 7 ||
    persisted?.historyRetentionDays === 30 ||
    persisted?.historyRetentionDays === 90 ||
    persisted?.historyRetentionDays === 180 ||
    persisted?.historyRetentionDays === 365
  ) {
    manager.pruneTerminalHistory(
      Date.now() - persisted.historyRetentionDays * 24 * 60 * 60 * 1000,
    );
  }
  manager.start();
  void loadYtdlpStatus();
  return true;
}

function registerAppProtocol(): void {
  if (!isDev) {
    const buildDir = path.resolve(__dirname, "..", "build");
    const realBuildDir = fs.realpath(buildDir).catch(() => null);
    protocol.handle("app", async (request) => {
      const assetPath = resolveAppProtocolPath(request.url, buildDir);
      if (!assetPath) return appNotFoundResponse();

      try {
        const [root, realAssetPath] = await Promise.all([
          realBuildDir,
          fs.realpath(assetPath),
        ]);
        if (!root || !isPathInside(root, realAssetPath)) {
          return appNotFoundResponse();
        }
        const asset = await fs.stat(realAssetPath);
        if (!asset.isFile()) return appNotFoundResponse();

        const response = await net.fetch(
          pathToFileURL(realAssetPath).toString(),
        );
        return response.ok ? response : appNotFoundResponse();
      } catch {
        return appNotFoundResponse();
      }
    });
  }
}

function registerApplicationActivation(): void {
  app.on("activate", () => {
    if (mainWindow === null) createWindow();
    else showMainWindow();
  });
}

app.whenReady().then(() => {
  if (hasSingleInstanceLock) return startApplication();
});

app.on("second-instance", () => {
  showMainWindow();
});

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
  tray?.destroy();
  tray = null;
  db?.close();
  db = null;
});
