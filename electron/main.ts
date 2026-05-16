import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  Menu,
  nativeImage,
  screen,
  shell,
  protocol,
  net,
  OpenDialogOptions,
  Tray,
} from "electron";

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { secure: true, standard: true, supportFetchAPI: true } },
]);

// Prevent Chromium from dlopen-ing libgtk-4 alongside libgtk-3, which causes
// a fatal GTK version conflict on Linux (Electron 34+, Chromium 134+).
if (process.platform === "linux") {
  app.commandLine.appendSwitch("gtk-version", "3");
}
import * as path from "path";
import { Manager } from "./manager";
import { YtdlpBin, YtdlpStatus } from "./ytdlp";
import { JobsDb } from "./db";
import { ExtractionPipeline } from "./extract/pipeline";
import { YtdlpProbeBackend } from "./extract/backends/ytdlp";
import { GenericProbeBackend } from "./extract/backends/generic";
import { AjaxEmbedProbeBackend } from "./extract/backends/ajax-embed";
import { BrowserProbeBackend } from "./extract/backends/browser";
import { AdapterRegistryBackend, registeredSiteAdapters } from "./extract/adapters";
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

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let manager: Manager;
let ytdlp: YtdlpBin;
let extractionPipeline: ExtractionPipeline;
let db: JobsDb | null = null;
let quitAllowed = false;
let quitCheckInProgress = false;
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
    icon: path.join(__dirname, "..", "build-resources", "icon.png"),
    frame: false,
    titleBarStyle: isMac ? "hiddenInset" : "hidden",
    trafficLightPosition: isMac ? { x: 14, y: 14 } : undefined,
    backgroundColor: "#1a1a1d",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  if (stored?.maximized) mainWindow.maximize();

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
    const DEV_URL = "http://localhost:1420";
    let retries = 0;
    const tryLoad = () => mainWindow?.loadURL(DEV_URL).catch(() => {});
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
    .createFromPath(path.join(__dirname, "..", "build-resources", "icon.png"))
    .resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setToolTip("Fetchlane");
  tray.on("click", showMainWindow);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Show Fetchlane", click: showMainWindow },
      { type: "separator" },
      { label: "Quit", click: () => void requestQuitWithDownloadCheck("app-quit") },
    ]),
  );
}

function setYtdlpStatus(
  patch: Partial<YtdlpStatus> | ((prev: YtdlpStatus) => YtdlpStatus),
): YtdlpStatus {
  ytdlpStatus =
    typeof patch === "function" ? patch(ytdlpStatus) : { ...ytdlpStatus, ...patch };
  safeEmit("ytdlp://status", ytdlpStatus);
  return ytdlpStatus;
}

function friendlyError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

async function loadYtdlpStatus(): Promise<YtdlpStatus> {
  try {
    const status = await ytdlp.getStatus();
    return setYtdlpStatus(status);
  } catch (error) {
    return setYtdlpStatus((prev) => ({
      ...prev,
      phase: "error",
      error: friendlyError(error),
      message: "Fetchlane could not read the current yt-dlp version.",
      checkedAt: Date.now(),
    }));
  }
}

async function checkYtdlpStatus(autoApply: boolean): Promise<YtdlpStatus> {
  setYtdlpStatus((prev) => ({
    ...prev,
    phase: "checking",
    error: null,
    message: "Checking for yt-dlp updates…",
  }));
  try {
    const checked = await ytdlp.checkForUpdates();
    setYtdlpStatus(checked);
    if (autoApply && checked.updateAvailable && checked.updateSupported) {
      return await applyYtdlpUpdate(true);
    }
    return checked;
  } catch (error) {
    return setYtdlpStatus((prev) => ({
      ...prev,
      phase: "error",
      error: friendlyError(error),
      message: "Fetchlane could not check for yt-dlp updates.",
      checkedAt: Date.now(),
    }));
  }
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
  try {
    const updated = await ytdlp.applyUpdate();
    return setYtdlpStatus(updated);
  } catch (error) {
    return setYtdlpStatus((prev) => ({
      ...prev,
      phase: "error",
      error: friendlyError(error),
      message: "Fetchlane could not install the yt-dlp update.",
      checkedAt: Date.now(),
    }));
  }
}

function sanitizeOpenDialogOptions(value: unknown): OpenDialogOptions {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  const out: OpenDialogOptions = {};
  if (Array.isArray(raw.properties)) {
    type OpenDialogProperty = NonNullable<OpenDialogOptions["properties"]>[number];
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
        ? ["Keep downloading in background", "Cancel downloads and quit", "Keep app open"]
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
  const initialMax =
    typeof persisted?.maxConcurrent === "number" && persisted.maxConcurrent >= 1
      ? Math.floor(persisted.maxConcurrent)
      : 2;
  if (persisted?.customYtdlpPath) ytdlp.setCustomPath(persisted.customYtdlpPath);
  if (persisted?.cookiesFromBrowser) {
    ytdlp.setCookiesFromBrowser(persisted.cookiesFromBrowser);
  }
  manager = new Manager(ytdlp, initialMax, safeEmit, db);
  const archivePath = path.join(appDataDir, "download-archive.txt");
  manager.setDownloadArchive(persisted?.useDownloadArchive ?? false, archivePath);
  manager.setNetworkOptions({
    rateLimit: persisted?.rateLimit ?? "",
    retries: persisted?.retries ?? 10,
    concurrentFragments: persisted?.concurrentFragments ?? 1,
    proxy: persisted?.proxy ?? "",
  });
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
  ipcMain.handle("resume", (_, id: unknown) => manager.resume(asId(id)));
  ipcMain.handle("cancel", (_, id: unknown) => manager.cancel(asId(id)));
  ipcMain.handle("remove", (_, id: unknown) => manager.remove(asId(id)));
  ipcMain.handle("list-jobs", () => manager.listJobs());
  ipcMain.handle("ytdlp-status", () => ytdlpStatus);
  ipcMain.handle("ytdlp-check", () => checkYtdlpStatus(false));
  ipcMain.handle("ytdlp-update", () => applyYtdlpUpdate(false));
  ipcMain.handle("ytdlp-set-custom-path", (_, p: unknown) => {
    const customPath = p === null || p === "" ? null : asPath(p, "customYtdlpPath");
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
  ipcMain.handle(
    "set-network-options",
    (_, opts: unknown) => {
      manager.setNetworkOptions(validateNetworkOptions(opts));
    },
  );
  ipcMain.handle("get-downloads-dir", () => app.getPath("downloads"));
  ipcMain.handle(
    "show-open-dialog",
    (_, opts: unknown) =>
      dialog.showOpenDialog(mainWindow!, sanitizeOpenDialogOptions(opts))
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
    const buildDir = path.join(__dirname, "..", "build");
    protocol.handle("app", (request) => {
      let { pathname } = new URL(request.url);
      if (pathname === "/") pathname = "/index.html";
      return net.fetch(`file://${path.join(buildDir, pathname)}`);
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
