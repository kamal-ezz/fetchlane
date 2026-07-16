import { contextBridge, ipcRenderer, IpcRendererEvent } from "electron";

const on = (channel: string, cb: (...args: unknown[]) => void) => {
  const listener = (_event: IpcRendererEvent, ...args: unknown[]) => cb(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld("electronAPI", {
  probeUrl: (url: string) => ipcRenderer.invoke("probe-url", url),
  enqueue: (spec: unknown) => ipcRenderer.invoke("enqueue", spec),
  retry: (id: string) => ipcRenderer.invoke("retry", id),
  pause: (id: string) => ipcRenderer.invoke("pause", id),
  pauseAll: () => ipcRenderer.invoke("pause-all"),
  reorderQueue: (ids: string[]) => ipcRenderer.invoke("reorder-queue", ids),
  clearTerminalHistory: () => ipcRenderer.invoke("clear-terminal-history"),
  setHistoryRetention: (days: number) =>
    ipcRenderer.invoke("set-history-retention", days),
  resume: (id: string) => ipcRenderer.invoke("resume", id),
  cancel: (id: string) => ipcRenderer.invoke("cancel", id),
  remove: (id: string) => ipcRenderer.invoke("remove", id),
  listJobs: () => ipcRenderer.invoke("list-jobs"),
  ytdlpStatus: () => ipcRenderer.invoke("ytdlp-status"),
  ytdlpCheck: () => ipcRenderer.invoke("ytdlp-check"),
  ytdlpUpdate: () => ipcRenderer.invoke("ytdlp-update"),
  ytdlpSetCustomPath: (path: string | null) =>
    ipcRenderer.invoke("ytdlp-set-custom-path", path),
  ytdlpSetCookiesBrowser: (browser: string | null) =>
    ipcRenderer.invoke("ytdlp-set-cookies-browser", browser),
  dependencyHealth: () => ipcRenderer.invoke("dependency-health"),
  storageCheck: (directory: string, requiredBytes: number | null) =>
    ipcRenderer.invoke("storage-check", directory, requiredBytes),
  clipboardReadUrl: () => ipcRenderer.invoke("clipboard-read-url"),
  clipboardWriteText: (value: string) =>
    ipcRenderer.invoke("clipboard-write-text", value),
  setDesktopNotifications: (enabled: boolean) =>
    ipcRenderer.invoke("set-desktop-notifications", enabled),
  setMaxConcurrent: (n: number) => ipcRenderer.invoke("set-max-concurrent", n),
  setUseDownloadArchive: (enabled: boolean) =>
    ipcRenderer.invoke("set-use-download-archive", enabled),
  setNetworkOptions: (opts: unknown) =>
    ipcRenderer.invoke("set-network-options", opts),
  getDownloadsDir: () => ipcRenderer.invoke("get-downloads-dir"),
  showOpenDialog: (opts: unknown) => ipcRenderer.invoke("show-open-dialog", opts),
  openPath: (path: string) => ipcRenderer.invoke("open-path", path),
  showInFolder: (path: string) => ipcRenderer.invoke("show-in-folder", path),
  settingsLoad: () => ipcRenderer.invoke("settings-load"),
  settingsSave: (value: unknown) => ipcRenderer.invoke("settings-save", value),
  presetsLoad: () => ipcRenderer.invoke("presets-load"),
  presetsSave: (value: unknown) => ipcRenderer.invoke("presets-save", value),
  windowMinimize: () => ipcRenderer.invoke("window-minimize"),
  windowToggleMaximize: () => ipcRenderer.invoke("window-toggle-maximize"),
  windowClose: () => ipcRenderer.invoke("window-close"),
  windowIsMaximized: () => ipcRenderer.invoke("window-is-maximized"),
  windowPlatform: () => ipcRenderer.invoke("window-platform"),
  onJobProgress: (cb: (data: unknown) => void) => on("job://progress", cb),
  onJobState: (cb: (data: unknown) => void) => on("job://state", cb),
  onJobLog: (cb: (data: unknown) => void) => on("job://log", cb),
  onYtdlpStatus: (cb: (data: unknown) => void) => on("ytdlp://status", cb),
  onWindowMaximized: (cb: (data: unknown) => void) =>
    on("window://maximized", cb),
});
