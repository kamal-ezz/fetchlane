import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type {
  DialogOptions,
  EventChannel,
  EventChannels,
  InvokeArgs,
  InvokeChannel,
  InvokeResult,
} from "./shared/ipc";
import type { JobSpec } from "./shared/job.types";
import type { Preferences } from "./shared/preferences.types";

function invoke<C extends InvokeChannel>(
  channel: C,
  ...args: InvokeArgs<C>
): Promise<InvokeResult<C>> {
  return ipcRenderer.invoke(channel, ...args);
}

function subscription<C extends EventChannel>(channel: C) {
  return (callback: (data: EventChannels[C]) => void) => {
    const listener = (_event: IpcRendererEvent, data: EventChannels[C]) =>
      callback(data);
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  };
}

const electronAPI = {
  onJobsAdded: subscription("job://added"),
  onJobProgress: subscription("job://progress"),
  onJobState: subscription("job://state"),
  onJobPositions: subscription("job://positions"),
  onJobLog: subscription("job://log"),
  onWindowMaximized: subscription("window://maximized"),
  onPrepareQuit: subscription("window://prepare-quit"),
  onRuntimeInfo: subscription("runtime://info"),

  cancelProbe: () => invoke("cancel-probe"),
  probeUrl: (url: string) => invoke("probe-url", url),
  loadThumbnail: (url: string) => invoke("load-thumbnail", url),
  enqueueMany: (specs: JobSpec[], incognito = false) =>
    invoke("enqueue-many", specs, incognito),
  pause: (id: string) => invoke("pause", id),
  pauseAll: () => invoke("pause-all"),
  retry: (id: string) => invoke("retry", id),
  resume: (id: string) => invoke("resume", id),
  cancel: (id: string) => invoke("cancel", id),
  remove: (id: string) => invoke("remove", id),
  openJobLog: (id: string) => invoke("open-job-log", id),
  openJobOutput: (id: string) => invoke("open-job-output", id),
  historyPage: (query: string, offset: number, limit: number) =>
    invoke("history-page", query, offset, limit),
  completedDuplicateCounts: (specs: JobSpec[]) =>
    invoke("completed-duplicate-counts", specs),
  listJobs: () => invoke("list-jobs"),
  reorderQueue: (ids: string[]) => invoke("reorder-queue", ids),
  clearTerminalHistory: () => invoke("clear-terminal-history"),
  storageCheck: (directory: string, requiredBytes: number | null = null) =>
    invoke("storage-check", directory, requiredBytes),

  getDownloadsDir: () => invoke("get-downloads-dir"),
  showOpenDialog: (options: DialogOptions) =>
    invoke("show-open-dialog", options),
  openFolder: (path: string) => invoke("open-folder", path),
  showInFolder: (path: string) => invoke("show-in-folder", path),
  settingsLoad: () => invoke("settings-load"),
  openDataFolder: () => invoke("open-data-folder"),
  restartApp: () => invoke("restart-app"),
  runtimeInfo: () => invoke("runtime-info"),
  checkDependencyUpdate: () => invoke("dependency-update-check"),
  updateDependency: () => invoke("dependency-update"),
  repairTools: () => invoke("repair-tools"),
  settingsSave: (settings: Preferences) => invoke("settings-save", settings),
  preferencesSave: (settings: Preferences) =>
    invoke("preferences-save", settings),

  clipboardReadUrl: () => invoke("clipboard-read-url"),
  clipboardWriteText: (value: string) => invoke("clipboard-write-text", value),
  windowMinimize: () => invoke("window-minimize"),
  windowToggleMaximize: () => invoke("window-toggle-maximize"),
  windowClose: () => invoke("window-close"),
  setQuitGuardReady: () => invoke("window-quit-guard-ready"),
  completeQuitGuard: (id: number, allow: boolean) =>
    invoke("window-quit-guard-result", id, allow),
  windowIsMaximized: () => invoke("window-is-maximized"),
  windowPlatform: () => invoke("window-platform"),
};

export type ElectronAPI = typeof electronAPI;

contextBridge.exposeInMainWorld("electronAPI", electronAPI);
