import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  screen,
  shell,
  OpenDialogOptions,
} from "electron";

// Prevent Chromium from dlopen-ing libgtk-4 alongside libgtk-3, which causes
// a fatal GTK version conflict on Linux (Electron 34+, Chromium 134+).
if (process.platform === "linux") {
  app.commandLine.appendSwitch("gtk-version", "3");
}
import * as path from "path";
import { Manager } from "./manager";
import { YtdlpBin } from "./ytdlp";
import { JobsDb } from "./db";

const isDev = process.env.NODE_ENV === "development";

let mainWindow: BrowserWindow | null = null;
let manager: Manager;
let ytdlp: YtdlpBin;
let db: JobsDb | null = null;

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
    title: "ytp-dlp",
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
  mainWindow.on("close", () => {
    if (persistTimer) clearTimeout(persistTimer);
    flushBounds();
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
    mainWindow.loadFile(path.join(__dirname, "../build/index.html"));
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

app.whenReady().then(() => {
  const appDataDir = app.getPath("userData");
  ytdlp = new YtdlpBin(appDataDir);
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

  ipcMain.handle("probe-url", (_, url: string) => ytdlp.probeUrl(url));
  ipcMain.handle("enqueue", (_, spec) => manager.enqueue(spec));
  ipcMain.handle("pause", (_, id: string) => manager.pause(id));
  ipcMain.handle("resume", (_, id: string) => manager.resume(id));
  ipcMain.handle("cancel", (_, id: string) => manager.cancel(id));
  ipcMain.handle("remove", (_, id: string) => manager.remove(id));
  ipcMain.handle("list-jobs", () => manager.listJobs());
  ipcMain.handle("ytdlp-status", () => ytdlp.ensure(false));
  ipcMain.handle("ytdlp-check-update", () => ytdlp.ensure(true));
  ipcMain.handle("ytdlp-set-custom-path", (_, p: string | null) => {
    ytdlp.setCustomPath(p);
    return ytdlp.ensure(false);
  });
  ipcMain.handle("ytdlp-set-cookies-browser", (_, browser: string | null) => {
    ytdlp.setCookiesFromBrowser(browser);
    manager.setCookiesFromBrowser(browser);
  });
  ipcMain.handle("set-max-concurrent", (_, n: number) => {
    manager.setMaxConcurrent(n);
  });
  ipcMain.handle("set-use-download-archive", (_, enabled: boolean) => {
    manager.setDownloadArchive(!!enabled, archivePath);
  });
  ipcMain.handle(
    "set-network-options",
    (_, opts: Partial<{
      rateLimit: string;
      retries: number;
      concurrentFragments: number;
      proxy: string;
    }>) => {
      manager.setNetworkOptions(opts);
    },
  );
  ipcMain.handle("get-downloads-dir", () => app.getPath("downloads"));
  ipcMain.handle(
    "show-open-dialog",
    (_, opts: OpenDialogOptions) =>
      dialog.showOpenDialog(mainWindow!, opts)
  );
  ipcMain.handle("open-path", async (_, p: string) => {
    const err = await shell.openPath(p);
    return err || null;
  });
  ipcMain.handle("show-in-folder", (_, p: string) => {
    shell.showItemInFolder(p);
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

  createWindow();

  app.on("activate", () => {
    if (mainWindow === null) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  db?.close();
  db = null;
});
