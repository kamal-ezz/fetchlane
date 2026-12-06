import { BrowserWindow, nativeTheme, screen } from "electron";
import type { JobsDb } from "../services/db";
import { isTrustedRendererUrl } from "../core/security";
import { isVisibleOnAnyWorkArea } from "../core/window-bounds";
import type { EventChannel, EventChannels } from "../shared/ipc";

const BOUNDS_PERSIST_DELAY_MS = 400;

interface WindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized?: boolean;
}

export interface MainWindowOptions {
  isDev: boolean;
  devOrigin: string;
  iconPath: string;
  preloadPath: string;
  db: JobsDb | null;
  canClose: () => boolean;
  onCloseRequested: () => void;
  // Ctrl+Q (⌘Q on macOS) quits even when closing only hides the window.
  onQuitRequested: () => void;
}

function handleWindowClose(
  canClose: boolean,
  preventDefault: () => void,
  onCloseRequested: () => void,
): void {
  if (canClose) return;
  preventDefault();
  onCloseRequested();
}

function denySessionPermissions(targetSession: Electron.Session): void {
  targetSession.setPermissionCheckHandler(() => false);
  targetSession.setPermissionRequestHandler(
    (_contents, _permission, callback) => {
      callback(false);
    },
  );
  targetSession.setDevicePermissionHandler(() => false);
}

export class MainWindowController {
  private window: BrowserWindow | null = null;
  private persistTimer: NodeJS.Timeout | null = null;

  constructor(private readonly options: MainWindowOptions) {}

  get current(): BrowserWindow | null {
    return this.window && !this.window.isDestroyed() ? this.window : null;
  }

  emit<C extends EventChannel>(channel: C, data: EventChannels[C]): void {
    this.current?.webContents.send(channel, data);
  }

  show(): void {
    const existing = this.current;
    if (!existing) {
      this.create();
      return;
    }
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
  }

  create(): BrowserWindow {
    const stored = this.options.db?.kvGet<WindowState>("window") ?? null;
    const width = stored?.width ?? 960;
    const height = stored?.height ?? 640;
    let x = stored?.x;
    let y = stored?.y;
    if (
      x !== undefined &&
      y !== undefined &&
      !isVisibleOnAnyWorkArea(
        { x, y, width, height },
        screen.getAllDisplays().map((display) => display.workArea),
      )
    ) {
      x = undefined;
      y = undefined;
    }

    const isMac = process.platform === "darwin";
    const window = new BrowserWindow({
      width,
      height,
      x,
      y,
      title: "Fetchlane",
      icon: this.options.iconPath,
      frame: false,
      titleBarStyle: isMac ? "hiddenInset" : "hidden",
      trafficLightPosition: isMac ? { x: 14, y: 14 } : undefined,
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#111c26" : "#faf4ed",
      webPreferences: {
        preload: this.options.preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        webSecurity: true,
      },
    });
    this.window = window;
    if (stored?.maximized) window.maximize();

    this.guard(window);
    this.trackBounds(window);
    this.load(window);

    window.on("closed", () => {
      this.window = null;
    });
    return window;
  }

  private trustedUrl(url: string): boolean {
    return isTrustedRendererUrl(
      url,
      this.options.isDev ? this.options.devOrigin : null,
    );
  }

  isTrustedFrame(frame: Electron.WebFrameMain | null): boolean {
    const window = this.current;
    return (
      !!window &&
      !!frame &&
      !frame.isDestroyed() &&
      frame === window.webContents.mainFrame &&
      this.trustedUrl(frame.url)
    );
  }

  isTrustedSender(contents: Electron.WebContents): boolean {
    return this.current?.webContents === contents;
  }

  private guard(window: BrowserWindow): void {
    const contents = window.webContents;
    denySessionPermissions(contents.session);
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.on("before-input-event", (event, input) => {
      if (
        input.type === "keyDown" &&
        input.key.toLowerCase() === "q" &&
        (process.platform === "darwin" ? input.meta : input.control) &&
        !input.alt &&
        !input.shift
      ) {
        event.preventDefault();
        this.options.onQuitRequested();
      }
    });
    contents.on("will-navigate", (event) => {
      if (!this.trustedUrl(event.url)) event.preventDefault();
    });
    contents.on("will-redirect", (event) => {
      if (event.isMainFrame && !this.trustedUrl(event.url)) {
        event.preventDefault();
      }
    });
  }

  private trackBounds(window: BrowserWindow): void {
    const flush = () => {
      if (!this.current) return;
      const maximized = window.isMaximized();
      const bounds = maximized ? window.getNormalBounds() : window.getBounds();
      this.options.db?.kvSet("window", {
        width: bounds.width,
        height: bounds.height,
        x: bounds.x,
        y: bounds.y,
        maximized,
      } satisfies WindowState);
    };
    const persist = () => {
      if (this.persistTimer) clearTimeout(this.persistTimer);
      this.persistTimer = setTimeout(flush, BOUNDS_PERSIST_DELAY_MS);
    };

    window.on("resize", persist);
    window.on("move", persist);
    window.on("maximize", persist);
    window.on("unmaximize", persist);
    window.on("maximize", () => this.emit("window://maximized", true));
    window.on("unmaximize", () => this.emit("window://maximized", false));
    window.on("close", (event) => {
      if (this.persistTimer) clearTimeout(this.persistTimer);
      flush();
      handleWindowClose(
        this.options.canClose(),
        () => event.preventDefault(),
        this.options.onCloseRequested,
      );
    });
  }

  private load(window: BrowserWindow): void {
    if (!this.options.isDev) {
      void window.loadURL("app://localhost/");
      return;
    }
    let retries = 0;
    const tryLoad = () =>
      this.current?.loadURL(this.options.devOrigin).catch(() => {});
    window.webContents.on("did-fail-load", (_event, code) => {
      if (code === -102 && retries++ < 30) setTimeout(tryLoad, 1000);
    });
    void tryLoad();
  }
}
