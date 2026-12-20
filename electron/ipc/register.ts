import {
  app,
  clipboard,
  dialog,
  shell,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from "electron";
import { stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { asUrl, validateSettings } from "../core/validation/schemas";
import {
  retentionCutoffMs,
  type Preferences,
} from "../shared/preferences.types";
import type { ExtractionPipeline } from "../extract/pipeline";
import type { JobsDb } from "../services/db";
import type { Manager } from "../services/manager";
import { checkOutputStorage } from "../services/storage";
import { loadThumbnailDataUrl } from "../services/thumbnail";
import type { RuntimeInfo } from "../services/runtime-info";
import type { YtdlpUpdateInfo } from "../services/tools";
import type { InvokeArgs, InvokeChannel, InvokeResult } from "../shared/ipc";
import { ipcArguments } from "./arguments";

export { sanitizeOpenDialogOptions } from "./arguments";

type Handler<C extends InvokeChannel> = (
  event: IpcMainInvokeEvent,
  ...args: InvokeArgs<C>
) => InvokeResult<C> | Promise<InvokeResult<C>>;

type IpcHandlers = { [C in InvokeChannel]: Handler<C> };

interface TrustedIpcMain {
  handle(
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
  ): void;
}

interface Dependencies {
  pipeline: ExtractionPipeline;
  manager: Manager;
  db: JobsDb | null;
  getWindow: () => BrowserWindow | null;
  setQuitGuardReady: (event: IpcMainInvokeEvent) => void;
  completeQuitGuard: (id: number, allow: boolean) => void;
  setDesktopNotifications: (enabled: boolean) => void;
  runtimeInfo: () => Promise<RuntimeInfo>;
  restartApp: () => void;
  applyBackgroundSettings: (settings: Preferences) => void;
  checkDependencyUpdate: () => Promise<YtdlpUpdateInfo>;
  updateDependency: () => Promise<RuntimeInfo>;
  repairTools: () => Promise<RuntimeInfo>;
  // Runs a task once no tool is being replaced.
  withTools: <T>(task: () => Promise<T>) => Promise<T>;
}

export function registerIpcHandlers(
  ipcMain: TrustedIpcMain,
  dependencies: Dependencies,
): void {
  const handlers = ipcHandlers(dependencies);
  for (const channel of Object.keys(handlers) as InvokeChannel[]) {
    // TypeScript cannot pair one channel's parser with the same channel's
    // handler through a union key; both maps are checked per channel above.
    const handle = handlers[channel] as UncheckedHandler;
    const parse = ipcArguments[channel];
    ipcMain.handle(channel, async (event, ...raw) =>
      handle(event, ...(await parse(raw))),
    );
  }
}

type UncheckedHandler = (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => unknown;

// Typed against the shared contract, so a channel the preload exposes but
// nothing handles, or a handler returning the wrong shape, fails to compile.
// Arguments arrive already validated by ipcArguments.
function ipcHandlers(dependencies: Dependencies): IpcHandlers {
  const { pipeline, manager, db } = dependencies;
  // Only the interactive check is superseded. A running download owns its
  // own signal while refreshing an expired stream.
  let currentProbe: AbortController | undefined;
  async function probe(url: string) {
    currentProbe?.abort();
    const controller = new AbortController();
    currentProbe = controller;
    try {
      return await dependencies.withTools(() =>
        pipeline.probe(url, controller.signal),
      );
    } finally {
      currentProbe = currentProbe === controller ? undefined : currentProbe;
    }
  }
  return {
    "probe-url": (_, url) => probe(url),
    "cancel-probe": () => currentProbe?.abort(),
    "load-thumbnail": (_, url) => loadThumbnailDataUrl(url),
    "enqueue-many": (_, specs, incognito) =>
      manager.enqueueMany(specs, incognito),
    pause: (_, id) => manager.pause(id),
    "pause-all": () => manager.pauseAll(),
    "reorder-queue": (_, ids) => manager.reorderQueue(ids),
    "clear-terminal-history": () => manager.clearTerminalHistory(),
    retry: (_, id) => manager.retry(id),
    resume: (_, id) => manager.resume(id),
    cancel: (_, id) => manager.cancel(id),
    remove: (_, id) => manager.remove(id),
    "list-jobs": () => manager.listActiveJobs(),
    "history-page": (_, query, offset, limit) =>
      manager.historyPageAsync(query, offset, limit),
    "completed-duplicate-counts": (_, specs) =>
      manager.completedDuplicateCounts(specs),
    "storage-check": (_, directory, requiredBytes) =>
      checkOutputStorage(directory, requiredBytes ?? null),
    // A single web link on the clipboard, offered as the next download.
    "clipboard-read-url": () => {
      const text = clipboard.readText("clipboard").trim();
      if (!text || text.length > 4096 || /\s/.test(text)) return null;
      try {
        return asUrl(text);
      } catch {
        return null;
      }
    },
    "clipboard-write-text": (_, value) => {
      clipboard.writeText(value, "clipboard");
    },
    "get-downloads-dir": () => app.getPath("downloads"),
    "show-open-dialog": (_, options) => {
      const window = dependencies.getWindow();
      if (!window) throw new Error("The main window is not available");
      return dialog.showOpenDialog(window, options);
    },
    // shell.openPath launches executables, so the renderer can only open
    // folders and the files Fetchlane itself downloaded or logged.
    "open-folder": async (_, folder) => {
      const isFolder = await stat(folder).then(
        (entry) => entry.isDirectory(),
        () => false,
      );
      return openPathOrMessage(
        isFolder ? folder : null,
        "This folder no longer exists.",
      );
    },
    "open-job-output": async (_, id) => {
      const target = manager.outputFile(id);
      if (!target) return "This download has no file to open yet.";
      const exists = await stat(target).then(
        (entry) => entry.isFile(),
        () => false,
      );
      return openPathOrMessage(
        exists ? target : null,
        "This downloaded file no longer exists.",
      );
    },
    "open-job-log": async (_, id) =>
      openPathOrMessage(
        manager.logPath(id),
        "No log has been recorded for this download yet.",
      ),
    "show-in-folder": (_, path) => {
      shell.showItemInFolder(path);
    },
    "settings-load": () =>
      restorePreference(db?.kvGet("settings"), validateSettings),
    "runtime-info": () => dependencies.runtimeInfo(),
    "dependency-update-check": () => dependencies.checkDependencyUpdate(),
    "dependency-update": () => dependencies.updateDependency(),
    "repair-tools": () => dependencies.repairTools(),
    "open-data-folder": () => openLocalPath(app.getPath("userData")),
    "restart-app": () => dependencies.restartApp(),
    "settings-save": (_, settings) => {
      requireDb(db).kvSet("settings", settings);
    },
    "preferences-save": async (_, validatedSettings) => {
      requireDb(db).kvSet("settings", validatedSettings);
      manager.setNetworkOptions(validatedSettings);
      dependencies.setDesktopNotifications(
        validatedSettings.desktopNotifications,
      );
      dependencies.applyBackgroundSettings(validatedSettings);
      manager.setMaxConcurrent(validatedSettings.maxConcurrent);
      if (validatedSettings.historyRetentionDays <= 0) return;
      try {
        await manager.pruneTerminalHistory(
          retentionCutoffMs(validatedSettings.historyRetentionDays),
        );
      } catch (error) {
        console.error("Could not finish pruning download history:", error);
      }
    },
    "window-minimize": () => dependencies.getWindow()?.minimize(),
    "window-toggle-maximize": () => {
      const window = dependencies.getWindow();
      if (!window) return false;
      window[window.isMaximized() ? "unmaximize" : "maximize"]();
      return window.isMaximized();
    },
    "window-close": () => dependencies.getWindow()?.close(),
    "window-quit-guard-ready": (event) => dependencies.setQuitGuardReady(event),
    "window-quit-guard-result": (_, id, allow) =>
      dependencies.completeQuitGuard(id, allow),
    "window-is-maximized": () =>
      dependencies.getWindow()?.isMaximized() ?? false,
    "window-platform": () => process.platform,
  };
}

function restorePreference<T>(
  value: unknown,
  validate: (value: unknown) => T,
): T | null {
  if (value === null || value === undefined) return null;
  try {
    return validate(value);
  } catch {
    return null;
  }
}

function requireDb(db: JobsDb | null): JobsDb {
  if (!db)
    throw new Error(
      "Settings cannot be saved because the database is unavailable.",
    );
  return db;
}

async function openPathOrMessage(
  target: string | null,
  emptyMessage: string,
): Promise<string | null> {
  if (!target) return emptyMessage;
  return openLocalPath(target);
}

async function openLocalPath(target: string): Promise<string | null> {
  // Electron 36 on Linux launches the opener without resolving openPath.
  if (process.platform === "linux") {
    await shell.openExternal(pathToFileURL(target).href);
    return null;
  }
  return (await shell.openPath(target)) || null;
}
