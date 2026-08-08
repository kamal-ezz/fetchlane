import { app, Menu, nativeImage, shell, Tray } from "electron";
import type { Manager } from "../services/manager";
import type { MainWindowController } from "./main-window";

const TRAY_UPDATE_INTERVAL_MS = 250;
const TRAY_ICON_SIZE = 18;

export interface TrayOptions {
  window: MainWindowController;
  manager: () => Manager | null;
  idleIconPath: string;
  downloadingIconPath: string;
  onQuit: () => void;
}

export interface TrayController {
  create(): void;
  scheduleRefresh(): void;
  destroy(): void;
}

function trayImage(source: string) {
  return nativeImage
    .createFromPath(source)
    .resize({ width: TRAY_ICON_SIZE, height: TRAY_ICON_SIZE });
}

export function createTrayController(options: TrayOptions): TrayController {
  let tray: Tray | null = null;
  let refreshTimer: NodeJS.Timeout | null = null;

  function refresh(): void {
    if (!tray) return;
    const jobs = options.manager()?.listJobs() ?? [];
    const downloading = jobs.filter(
      (job) => job.state === "running" || job.state === "pausing",
    ).length;
    const pausable = jobs.filter(
      (job) => job.state === "running" || job.state === "queued",
    ).length;
    const paused = jobs.filter((job) => job.state === "paused").length;

    tray.setImage(
      trayImage(
        downloading > 0 ? options.downloadingIconPath : options.idleIconPath,
      ),
    );
    tray.setToolTip(
      downloading > 0
        ? `Fetchlane — downloading ${downloading} item${downloading === 1 ? "" : "s"}`
        : "Fetchlane",
    );
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Show Fetchlane", click: () => options.window.show() },
        {
          label:
            pausable || paused
              ? `${pausable} active · ${paused} paused`
              : "No active downloads",
          enabled: false,
        },
        { type: "separator" },
        {
          label: "Pause all downloads",
          enabled: pausable > 0,
          click: () => options.manager()?.pauseAll(),
        },
        {
          label: "Resume paused downloads",
          enabled: paused > 0,
          click: () => {
            const manager = options.manager();
            for (const job of manager?.listJobs() ?? []) {
              if (job.state === "paused") manager?.resume(job.id);
            }
          },
        },
        {
          label: "Open System Downloads Folder",
          click: () => void shell.openPath(app.getPath("downloads")),
        },
        { type: "separator" },
        { label: "Quit", click: options.onQuit },
      ]),
    );
  }

  return {
    create() {
      if (tray) return;
      tray = new Tray(trayImage(options.idleIconPath));
      tray.on("click", () => options.window.show());
      refresh();
    },
    scheduleRefresh() {
      if (!tray || refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        refresh();
      }, TRAY_UPDATE_INTERVAL_MS);
    },
    destroy() {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = null;
      tray?.destroy();
      tray = null;
    },
  };
}
