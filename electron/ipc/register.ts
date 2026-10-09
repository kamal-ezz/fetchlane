import {
  app,
  clipboard,
  dialog,
  shell,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from "electron";
import { assertSafeProbeUrl } from "../core/url-security";
import { validateJobSpec } from "../core/validation/job-spec";
import { validateNetworkOptions } from "../core/validation/network";
import { validatePresets } from "../core/validation/presets";
import {
  asId,
  asPath,
  asPositiveInt,
  asUrl,
} from "../core/validation/primitives";
import { validateSettings } from "../core/validation/settings";
import {
  HISTORY_RETENTION_DAYS,
  isHistoryRetentionDays,
} from "../core/preferences.types";
import type { ExtractionPipeline } from "../extract/pipeline";
import type { JobsDb } from "../services/db";
import type { Manager } from "../services/manager";
import { checkOutputStorage } from "../services/storage";
import { loadThumbnailDataUrl } from "../services/thumbnail";
import type { DependencyId, RuntimeInfo } from "../services/runtime-info";

const MAX_ENQUEUE_BATCH = 500;
const ENQUEUE_VALIDATION_CONCURRENCY = 8;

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
  setDesktopNotifications: (enabled: boolean) => void;
  runtimeInfo: () => Promise<RuntimeInfo>;
  chooseExecutable: (id: DependencyId, reset: boolean) => Promise<RuntimeInfo>;
  restartApp: () => void;
}

export function registerIpcHandlers(
  ipcMain: TrustedIpcMain,
  dependencies: Dependencies,
): void {
  const { pipeline, manager, db } = dependencies;
  ipcMain.handle("probe-url", (_, url) => pipeline.probe(asUrl(url)));
  ipcMain.handle("load-thumbnail", (_, url) =>
    loadThumbnailDataUrl(asUrl(url)),
  );
  ipcMain.handle("enqueue", async (_, spec) =>
    manager.enqueue(await validatedJobSpec(spec)),
  );
  ipcMain.handle("enqueue-many", async (_, values) => {
    if (!Array.isArray(values) || values.length > MAX_ENQUEUE_BATCH) {
      throw new Error(`A batch can contain up to ${MAX_ENQUEUE_BATCH} jobs`);
    }
    return manager.enqueueMany(await validatedJobSpecs(values));
  });
  ipcMain.handle("pause", (_, id) => manager.pause(asId(id)));
  ipcMain.handle("pause-all", () => manager.pauseAll());
  ipcMain.handle("reorder-queue", (_, ids) => {
    if (!Array.isArray(ids)) throw new Error("Queue order must be an array");
    return manager.reorderQueue(ids.map((id) => asId(id)));
  });
  ipcMain.handle("clear-terminal-history", () =>
    manager.clearTerminalHistory(),
  );
  ipcMain.handle("set-history-retention", (_, value) => {
    const days = retentionDays(value);
    return days > 0
      ? manager.pruneTerminalHistory(Date.now() - days * 24 * 60 * 60 * 1000)
      : 0;
  });
  ipcMain.handle("retry", (_, id) => manager.retry(asId(id)));
  ipcMain.handle("resume", (_, id) => manager.resume(asId(id)));
  ipcMain.handle("cancel", (_, id) => manager.cancel(asId(id)));
  ipcMain.handle("remove", (_, id) => manager.remove(asId(id)));
  ipcMain.handle("list-jobs", () => manager.listActiveJobs());
  ipcMain.handle("history-page", (_, query, offset, limit) => {
    if (typeof query !== "string" || query.length > 2000)
      throw new Error("Invalid history search");
    if (
      typeof offset !== "number" ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    )
      throw new Error("Invalid history offset");
    return manager.historyPage(
      query,
      offset,
      asPositiveInt(limit, "page size", 100),
    );
  });
  ipcMain.handle("completed-duplicate-counts", (_, specs) => {
    if (!Array.isArray(specs) || specs.length > MAX_ENQUEUE_BATCH)
      throw new Error("Invalid duplicate batch");
    return manager.completedDuplicateCounts(specs.map(validateJobSpec));
  });
  ipcMain.handle("storage-check", (_, directory, requiredBytes) =>
    checkOutputStorage(
      asPath(directory, "outputDir"),
      optionalRequiredBytes(requiredBytes),
    ),
  );
  ipcMain.handle("clipboard-write-text", (_, value) => {
    if (typeof value !== "string" || value.length > 256 * 1024) {
      throw new Error("Clipboard text must be a string no larger than 256 KiB");
    }
    clipboard.writeText(value, "clipboard");
  });
  ipcMain.handle("set-desktop-notifications", (_, enabled) => {
    if (typeof enabled !== "boolean") {
      throw new Error("desktopNotifications must be a boolean");
    }
    dependencies.setDesktopNotifications(enabled);
  });
  ipcMain.handle("set-max-concurrent", (_, value) => {
    manager.setMaxConcurrent(asPositiveInt(value, "maxConcurrent", 16));
  });
  ipcMain.handle("set-network-options", (_, options) => {
    manager.setNetworkOptions(validateNetworkOptions(options));
  });
  ipcMain.handle("get-downloads-dir", () => app.getPath("downloads"));
  ipcMain.handle("show-open-dialog", (_, options) => {
    const window = dependencies.getWindow();
    if (!window) throw new Error("The main window is not available");
    return dialog.showOpenDialog(window, sanitizeOpenDialogOptions(options));
  });
  ipcMain.handle("open-path", async (_, value) => {
    const error = await shell.openPath(asPath(value, "path"));
    return error || null;
  });
  ipcMain.handle("open-job-log", async (_, id) => {
    const logPath = manager.logPath(asId(id));
    if (!logPath) return "No log has been recorded for this download yet.";
    return (await shell.openPath(logPath)) || null;
  });
  ipcMain.handle("show-in-folder", (_, value) => {
    shell.showItemInFolder(asPath(value, "path"));
  });
  ipcMain.handle("settings-load", () =>
    restorePreference(db?.kvGet("settings"), validateSettings),
  );
  ipcMain.handle("runtime-info", () => dependencies.runtimeInfo());
  ipcMain.handle("choose-executable", (_, id, reset) => {
    if (id !== "ytDlp" && id !== "ffmpeg" && id !== "deno")
      throw new Error("Unknown dependency");
    if (typeof reset !== "boolean") throw new Error("Invalid reset option");
    return dependencies.chooseExecutable(id, reset);
  });
  ipcMain.handle("open-data-folder", () =>
    shell.openPath(app.getPath("userData")),
  );
  ipcMain.handle("restart-app", () => dependencies.restartApp());
  ipcMain.handle("settings-save", (_, value) => {
    requireDb(db).kvSet("settings", validateSettings(value));
  });
  ipcMain.handle("presets-load", () =>
    restorePreference(db?.kvGet("presets"), validatePresets),
  );
  ipcMain.handle("presets-save", (_, value) => {
    requireDb(db).kvSet("presets", validatePresets(value));
  });
  ipcMain.handle("preferences-save", (_, settings, presets) => {
    requireDb(db).kvSetMany([
      ["settings", validateSettings(settings)],
      ["presets", validatePresets(presets)],
    ]);
  });
  ipcMain.handle("window-minimize", () => dependencies.getWindow()?.minimize());
  ipcMain.handle("window-toggle-maximize", () => {
    const window = dependencies.getWindow();
    if (!window) return false;
    if (window.isMaximized()) window.unmaximize();
    else window.maximize();
    return window.isMaximized();
  });
  ipcMain.handle("window-close", () => dependencies.getWindow()?.close());
  ipcMain.handle(
    "window-is-maximized",
    () => dependencies.getWindow()?.isMaximized() ?? false,
  );
  ipcMain.handle("window-platform", () => process.platform);
}

async function validatedJobSpec(value: unknown) {
  const spec = validateJobSpec(value);
  const url = await assertSafeProbeUrl(spec.url);
  return { ...spec, url };
}

async function validatedJobSpecs(values: unknown[]) {
  const resolved = new Array<Awaited<ReturnType<typeof validatedJobSpec>>>(
    values.length,
  );
  let nextIndex = 0;
  const worker = async () => {
    for (;;) {
      const index = nextIndex++;
      if (index >= values.length) return;
      resolved[index] = await validatedJobSpec(values[index]);
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(ENQUEUE_VALIDATION_CONCURRENCY, values.length) },
      worker,
    ),
  );
  return resolved;
}

export function restorePreference<T>(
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

function optionalRequiredBytes(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value;
  }
  throw new Error("requiredBytes must be a non-negative number");
}

function retentionDays(value: unknown): number {
  if (isHistoryRetentionDays(value)) return value;
  throw new Error(
    `History retention must be one of ${HISTORY_RETENTION_DAYS.join(", ")} days`,
  );
}

export function sanitizeOpenDialogOptions(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Dialog options must be an object");
  }
  const options = value as Record<string, unknown>;
  const allowed = new Set([
    "title",
    "defaultPath",
    "buttonLabel",
    "properties",
  ]);
  for (const key of Object.keys(options)) {
    if (!allowed.has(key))
      throw new Error(`Dialog option is not supported: ${key}`);
  }
  const properties = options.properties;
  const supportedProperties = new Set(["openDirectory", "createDirectory"]);
  if (
    properties !== undefined &&
    (!Array.isArray(properties) ||
      properties.some((property) => !supportedProperties.has(property)))
  ) {
    throw new Error("Only directory selection is supported");
  }
  const dialogProperties: Electron.OpenDialogOptions["properties"] =
    properties?.includes("createDirectory")
      ? ["openDirectory", "createDirectory"]
      : ["openDirectory"];
  return {
    title:
      typeof options.title === "string"
        ? options.title.slice(0, 256)
        : undefined,
    defaultPath:
      typeof options.defaultPath === "string"
        ? asPath(options.defaultPath, "defaultPath")
        : undefined,
    buttonLabel:
      typeof options.buttonLabel === "string"
        ? options.buttonLabel.slice(0, 64)
        : undefined,
    properties: dialogProperties,
  };
}

function requireDb(db: JobsDb | null): JobsDb {
  if (!db)
    throw new Error(
      "Settings cannot be saved because the database is unavailable.",
    );
  return db;
}
