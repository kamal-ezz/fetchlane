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
  OpenDialogOptions,
  Tray,
  Notification,
  clipboard,
} from "electron";

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: { secure: true, standard: true, supportFetchAPI: true },
  },
]);

// Prevent Chromium from dlopen-ing libgtk-4 alongside libgtk-3, which causes
// a fatal GTK version conflict on Linux (Electron 34+, Chromium 134+).
if (process.platform === "linux") {
  app.commandLine.appendSwitch("gtk-version", "3");
  // Fetchlane has no GPU-heavy views. Software rendering avoids recurring
  // Chromium vsync/GPU-process crashes seen with some Wayland and Mesa setups.
  app.disableHardwareAcceleration();
}
import * as path from "path";
import { promises as fs } from "fs";
import { pathToFileURL } from "url";
import { DEFAULT_NETWORK_OPTIONS, Manager } from "./manager";
import { YtdlpBin, YtdlpStatus } from "./ytdlp";
import { JobsDb } from "./db";
import { checkFfmpegDependency } from "./dependencies";
import { extractClipboardUrl, notificationForJob } from "./desktop";
import { checkOutputStorage } from "./storage";
import { ExtractionPipeline } from "./extract/pipeline";
import { YtdlpProbeBackend } from "./extract/backends/ytdlp";
import { GenericProbeBackend } from "./extract/backends/generic";
import { AjaxEmbedProbeBackend } from "./extract/backends/ajax-embed";
import { BrowserProbeBackend } from "./extract/backends/browser";
import {
  AdapterRegistryBackend,
  registeredSiteAdapters,
} from "./extract/adapters";
import {
  isPathInside,
  isTrustedRendererUrl,
  resolveAppProtocolPath,
} from "./security";
import {
  asBrowser,
  asId,
  asPath,
  asPositiveInt,
  asUrl,
  validateJobSpec,
  validateNetworkOptions,
} from "./validation";

const isDev = process.env.NODE_ENV === "development";
const DEV_ORIGIN = "http://localhost:1420";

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
  updateSupported: true,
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
  autoUpdateYtdlp?: boolean;
  customYtdlpPath?: string | null;
  cookiesFromBrowser?: string | null;
  useDownloadArchive?: boolean;
  rateLimit?: string;
  retries?: number;
  concurrentFragments?: number;
  proxy?: string;
  desktopNotifications?: boolean;
  detectClipboardUrls?: boolean;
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
    icon: path.join(__dirname, "..", "build-assets", "icon.png"),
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
    if (!quitAllowed && manager?.unfinishedCount() > 0) {
      event.preventDefault();
      void requestQuitWithDownloadCheck("window-close");
    }
  });

  if (isDev) {
    let retries = 0;
    const tryLoad = () => mainWindow?.loadURL(DEV_ORIGIN).catch(() => {});
    mainWindow.webContents.on("did-fail-load", (_e, code) => {
      if (code === -102 /* ERR_CONNECTION_REFUSED */ && retries++ < 30) {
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
    icon: path.join(__dirname, "..", "build-assets", "icon.png"),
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
  const icon = nativeImage
    .createFromPath(path.join(__dirname, "..", "build-assets", "icon.png"))
    .resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.on("click", showMainWindow);
  updateTrayMenu();
}

function updateTrayMenu() {
  if (!tray) return;
  const currentJobs = manager?.listJobs() ?? [];
  const pausable = currentJobs.filter(
    (job) => job.state === "running" || job.state === "queued",
  ).length;
  const paused = currentJobs.filter((job) => job.state === "paused").length;
  const status =
    pausable || paused
      ? `${pausable} active · ${paused} paused`
      : "No active downloads";

  tray.setToolTip(
    pausable > 0
      ? `Fetchlane — ${pausable} active download${pausable === 1 ? "" : "s"}`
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
        click: () => void requestQuitWithDownloadCheck("app-quit"),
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

async function checkYtdlpStatus(autoApply: boolean): Promise<YtdlpStatus> {
  setYtdlpStatus((prev) => ({
    ...prev,
    phase: "checking",
    error: null,
    message: "Checking for yt-dlp updates…",
  }));
  return withYtdlpErrorStatus(
    "Fetchlane could not check for yt-dlp updates.",
    async () => {
      const checked = await ytdlp.checkForUpdates();
      setYtdlpStatus(checked);
      if (autoApply && checked.updateAvailable && checked.updateSupported) {
        return await applyYtdlpUpdate(true);
      }
      return checked;
    },
  );
}

async function applyYtdlpUpdate(background = false): Promise<YtdlpStatus> {
  setYtdlpStatus((prev) => ({
    ...prev,
    phase: "updating",
    error: null,
    message: background
      ? "Downloading the latest yt-dlp in the background…"
      : "Downloading the latest yt-dlp…",
  }));
  return withYtdlpErrorStatus(
    "Fetchlane could not install the yt-dlp update.",
    async () => setYtdlpStatus(await ytdlp.applyUpdate()),
  );
}

function sanitizeOpenDialogOptions(value: unknown): OpenDialogOptions {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  const out: OpenDialogOptions = {};
  if (Array.isArray(raw.properties)) {
    type OpenDialogProperty = NonNullable<
      OpenDialogOptions["properties"]
    >[number];
    const allowed = new Set<OpenDialogProperty>([
      "openFile",
      "openDirectory",
      "multiSelections",
      "showHiddenFiles",
      "createDirectory",
    ]);
    out.properties = raw.properties.filter(
      (p): p is OpenDialogProperty =>
        typeof p === "string" && allowed.has(p as OpenDialogProperty),
    );
  }
  if (typeof raw.defaultPath === "string" && path.isAbsolute(raw.defaultPath)) {
    out.defaultPath = raw.defaultPath;
  }
  return out;
}

async function requestQuitWithDownloadCheck(
  source: "window-close" | "app-quit",
): Promise<void> {
  if (quitCheckInProgress) return;
  quitCheckInProgress = true;
  try {
    const count = manager?.unfinishedCount() ?? 0;
    if (count > 0) {
      const canKeepDownloading =
        source === "window-close" && mainWindow && !mainWindow.isDestroyed();
      const buttons = canKeepDownloading
        ? [
            "Keep downloading in background",
            "Cancel downloads and quit",
            "Keep app open",
          ]
        : ["Keep app open", "Cancel downloads and quit"];
      const options = {
        type: "warning" as const,
        buttons,
        defaultId: 0,
        cancelId: canKeepDownloading ? 2 : 0,
        message: "Cancel active downloads and quit?",
        detail:
          `${count} download${count === 1 ? " is" : "s are"} still active or queued. ` +
          "You can keep Fetchlane running in the background, or quit and cancel them.",
      };
      const result =
        mainWindow && !mainWindow.isDestroyed()
          ? await dialog.showMessageBox(mainWindow, options)
          : await dialog.showMessageBox(options);
      if (canKeepDownloading && result.response === 0) {
        mainWindow?.hide();
        return;
      }
      if (result.response !== 1) return;
      await manager.cancelUnfinishedAndWait();
    }
    quitAllowed = true;
    app.quit();
  } finally {
    quitCheckInProgress = false;
  }
}

app.whenReady().then(() => {
  const appDataDir = app.getPath("userData");
  ytdlp = new YtdlpBin(appDataDir);
  extractionPipeline = new ExtractionPipeline([
    new AdapterRegistryBackend(registeredSiteAdapters()),
    new YtdlpProbeBackend(ytdlp),
    new GenericProbeBackend(),
    new AjaxEmbedProbeBackend(),
    new BrowserProbeBackend(),
  ]);
  try {
    db = new JobsDb(appDataDir);
  } catch (e) {
    console.error("Failed to open jobs db, history will not persist:", e);
    db = null;
  }
  const persisted = db?.kvGet<PersistedSettings>("settings") ?? null;
  desktopNotificationsEnabled = persisted?.desktopNotifications ?? true;
  const initialMax =
    typeof persisted?.maxConcurrent === "number" && persisted.maxConcurrent >= 1
      ? Math.floor(persisted.maxConcurrent)
      : 2;
  // Persisted settings are stored as an opaque blob, so re-validate the
  // fields that reach a process spawn, exactly like their IPC setters do.
  if (persisted?.customYtdlpPath) {
    try {
      ytdlp.setCustomPath(asPath(persisted.customYtdlpPath, "customYtdlpPath"));
    } catch (error) {
      console.error("Ignoring invalid persisted customYtdlpPath:", error);
    }
  }
  if (persisted?.cookiesFromBrowser) {
    try {
      ytdlp.setCookiesFromBrowser(asBrowser(persisted.cookiesFromBrowser));
    } catch (error) {
      console.error("Ignoring invalid persisted cookiesFromBrowser:", error);
    }
  }
  manager = new Manager(ytdlp, initialMax, emitManagerEvent, db);
  const archivePath = path.join(appDataDir, "download-archive.txt");
  manager.setDownloadArchive(
    persisted?.useDownloadArchive ?? false,
    archivePath,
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
    persisted?.historyRetentionDays === 30 ||
    persisted?.historyRetentionDays === 90
  ) {
    manager.pruneTerminalHistory(
      Date.now() - persisted.historyRetentionDays * 24 * 60 * 60 * 1000,
    );
  }
  manager.start();
  void loadYtdlpStatus().then(() =>
    checkYtdlpStatus(persisted?.autoUpdateYtdlp ?? true),
  );

  ipcMain.handle("probe-url", (_, url: unknown) =>
    extractionPipeline.probe(asUrl(url)),
  );
  ipcMain.handle("enqueue", (_, spec: unknown) =>
    manager.enqueue(validateJobSpec(spec)),
  );
  ipcMain.handle("retry", (_, id: unknown) => manager.retry(asId(id)));
  ipcMain.handle("pause", (_, id: unknown) => manager.pause(asId(id)));
  ipcMain.handle("pause-all", () => manager.pauseAll());
  ipcMain.handle("reorder-queue", (_, ids: unknown) => {
    if (!Array.isArray(ids)) throw new Error("Queue order must be an array");
    return manager.reorderQueue(ids.map((id) => asId(id)));
  });
  ipcMain.handle("clear-terminal-history", () =>
    manager.clearTerminalHistory(),
  );
  ipcMain.handle("set-history-retention", (_, days: unknown) => {
    if (days !== 0 && days !== 30 && days !== 90) {
      throw new Error("History retention must be 0, 30, or 90 days");
    }
    if (days > 0) {
      return manager.pruneTerminalHistory(
        Date.now() - days * 24 * 60 * 60 * 1000,
      );
    }
    return 0;
  });
  ipcMain.handle("resume", (_, id: unknown) => manager.resume(asId(id)));
  ipcMain.handle("cancel", (_, id: unknown) => manager.cancel(asId(id)));
  ipcMain.handle("remove", (_, id: unknown) => manager.remove(asId(id)));
  ipcMain.handle("list-jobs", () => manager.listJobs());
  ipcMain.handle("ytdlp-status", () => ytdlpStatus);
  ipcMain.handle("ytdlp-check", () => checkYtdlpStatus(false));
  ipcMain.handle("ytdlp-update", () => applyYtdlpUpdate(false));
  ipcMain.handle("dependency-health", () => checkFfmpegDependency());
  ipcMain.handle(
    "storage-check",
    (_, directory: unknown, requiredBytes: unknown) => {
      const required =
        requiredBytes === null || requiredBytes === undefined
          ? null
          : typeof requiredBytes === "number" &&
              Number.isFinite(requiredBytes) &&
              requiredBytes >= 0
            ? requiredBytes
            : (() => {
                throw new Error("requiredBytes must be a non-negative number");
              })();
      return checkOutputStorage(asPath(directory, "outputDir"), required);
    },
  );
  ipcMain.handle("clipboard-read-url", () =>
    extractClipboardUrl(clipboard.readText("clipboard")),
  );
  ipcMain.handle("clipboard-write-text", (_, value: unknown) => {
    if (typeof value !== "string" || value.length > 256 * 1024) {
      throw new Error("Clipboard text must be a string no larger than 256 KiB");
    }
    clipboard.writeText(value, "clipboard");
  });
  ipcMain.handle("set-desktop-notifications", (_, enabled: unknown) => {
    desktopNotificationsEnabled = enabled === true;
  });
  ipcMain.handle("ytdlp-set-custom-path", (_, p: unknown) => {
    const customPath =
      p === null || p === "" ? null : asPath(p, "customYtdlpPath");
    ytdlp.setCustomPath(customPath);
    return checkYtdlpStatus(false);
  });
  ipcMain.handle("ytdlp-set-cookies-browser", (_, browser: unknown) => {
    const safeBrowser = asBrowser(browser);
    ytdlp.setCookiesFromBrowser(safeBrowser);
    manager.setCookiesFromBrowser(safeBrowser);
  });
  ipcMain.handle("set-max-concurrent", (_, n: unknown) => {
    manager.setMaxConcurrent(asPositiveInt(n, "maxConcurrent", 8));
  });
  ipcMain.handle("set-use-download-archive", (_, enabled: unknown) => {
    manager.setDownloadArchive(!!enabled, archivePath);
  });
  ipcMain.handle("set-network-options", (_, opts: unknown) => {
    manager.setNetworkOptions(validateNetworkOptions(opts));
  });
  ipcMain.handle("get-downloads-dir", () => app.getPath("downloads"));
  ipcMain.handle("show-open-dialog", (_, opts: unknown) =>
    dialog.showOpenDialog(mainWindow!, sanitizeOpenDialogOptions(opts)),
  );
  ipcMain.handle("open-path", async (_, p: unknown) => {
    const err = await shell.openPath(asPath(p, "path"));
    return err || null;
  });
  ipcMain.handle("show-in-folder", (_, p: unknown) => {
    shell.showItemInFolder(asPath(p, "path"));
  });
  ipcMain.handle("settings-load", () => db?.kvGet("settings") ?? null);
  ipcMain.handle("settings-save", (_, value: unknown) => {
    db?.kvSet("settings", value);
  });
  ipcMain.handle("presets-load", () => db?.kvGet("presets") ?? null);
  ipcMain.handle("presets-save", (_, value: unknown) => {
    db?.kvSet("presets", value);
  });
  ipcMain.handle("window-minimize", () => mainWindow?.minimize());
  ipcMain.handle("window-toggle-maximize", () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  ipcMain.handle("window-close", () => mainWindow?.close());
  ipcMain.handle(
    "window-is-maximized",
    () => mainWindow?.isMaximized() ?? false,
  );
  ipcMain.handle("window-platform", () => process.platform);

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

  createWindow();
  createTray();

  app.on("activate", () => {
    if (mainWindow === null) createWindow();
    else showMainWindow();
  });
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
  void requestQuitWithDownloadCheck("app-quit");
});

app.on("will-quit", () => {
  tray?.destroy();
  tray = null;
  db?.close();
  db = null;
});
