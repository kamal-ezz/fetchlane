import { BrowserWindow } from "electron";
import { assertSafeProbeUrl, parseProbeUrl } from "../core/url-security";
import { getBuiltinBrowserSession } from "../services/builtin-browser-session";

export class BuiltinBrowserController {
  private window: BrowserWindow | null = null;

  constructor(private readonly iconPath: string) {}

  async open(url: string): Promise<void> {
    const safeUrl = await assertSafeProbeUrl(url);
    const window = this.current ?? this.create();
    window.show();
    window.focus();
    await window.loadURL(safeUrl);
  }

  close(): void {
    this.current?.destroy();
  }

  private get current(): BrowserWindow | null {
    return this.window && !this.window.isDestroyed() ? this.window : null;
  }

  private create(): BrowserWindow {
    const window = new BrowserWindow({
      width: 1100,
      height: 780,
      title: "Fetchlane Browser",
      icon: this.iconPath,
      autoHideMenuBar: true,
      backgroundColor: "#1a1a1d",
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        webSecurity: true,
        session: getBuiltinBrowserSession(),
      },
    });
    this.window = window;
    const contents = window.webContents;
    contents.setWindowOpenHandler(({ url }) => {
      void this.open(url).catch(() => {});
      return { action: "deny" };
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.on("will-frame-navigate", (event) => {
      try {
        parseProbeUrl(event.url);
      } catch {
        event.preventDefault();
      }
    });
    contents.on("will-redirect", (event) => {
      try {
        parseProbeUrl(event.url);
      } catch {
        event.preventDefault();
      }
    });
    contents.on("page-title-updated", (event, title) => {
      event.preventDefault();
      window.setTitle(
        title ? `${title} — Fetchlane Browser` : "Fetchlane Browser",
      );
    });
    window.on("closed", () => {
      this.window = null;
    });
    return window;
  }
}
