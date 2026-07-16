import type {
  Job,
  JobSpec,
  ProbeResult,
  ExtractionResult,
  Progress,
  YtdlpInfo,
  YtdlpStatus,
  DependencyHealth,
  StorageCheck,
  JobState,
} from "./types";

declare global {
  interface Window {
    electronAPI: {
      probeUrl: (url: string) => Promise<unknown>;
      enqueue: (spec: JobSpec) => Promise<unknown>;
      retry: (id: string) => Promise<unknown>;
      pause: (id: string) => Promise<unknown>;
      pauseAll: () => Promise<unknown>;
      reorderQueue: (ids: string[]) => Promise<unknown>;
      clearTerminalHistory: () => Promise<unknown>;
      setHistoryRetention: (days: number) => Promise<unknown>;
      resume: (id: string) => Promise<unknown>;
      cancel: (id: string) => Promise<unknown>;
      remove: (id: string) => Promise<unknown>;
      listJobs: () => Promise<unknown>;
      ytdlpStatus: () => Promise<unknown>;
      ytdlpCheck: () => Promise<unknown>;
      ytdlpUpdate: () => Promise<unknown>;
      ytdlpSetCustomPath: (path: string | null) => Promise<unknown>;
      ytdlpSetCookiesBrowser: (browser: string | null) => Promise<unknown>;
      dependencyHealth: () => Promise<unknown>;
      storageCheck: (
        directory: string,
        requiredBytes: number | null,
      ) => Promise<unknown>;
      clipboardReadUrl: () => Promise<unknown>;
      clipboardWriteText: (value: string) => Promise<unknown>;
      setDesktopNotifications: (enabled: boolean) => Promise<unknown>;
      setMaxConcurrent: (n: number) => Promise<unknown>;
      setUseDownloadArchive: (enabled: boolean) => Promise<unknown>;
      setNetworkOptions: (opts: {
        rateLimit: string;
        retries: number;
        concurrentFragments: number;
        proxy: string;
      }) => Promise<unknown>;
      getDownloadsDir: () => Promise<unknown>;
      showOpenDialog: (opts: unknown) => Promise<unknown>;
      openPath: (path: string) => Promise<unknown>;
      showInFolder: (path: string) => Promise<unknown>;
      settingsLoad: () => Promise<unknown>;
      settingsSave: (value: unknown) => Promise<unknown>;
      presetsLoad: () => Promise<unknown>;
      presetsSave: (value: unknown) => Promise<unknown>;
      windowMinimize: () => Promise<unknown>;
      windowToggleMaximize: () => Promise<unknown>;
      windowClose: () => Promise<unknown>;
      windowIsMaximized: () => Promise<unknown>;
      windowPlatform: () => Promise<unknown>;
      onJobProgress: (cb: (data: unknown) => void) => () => void;
      onJobState: (cb: (data: unknown) => void) => () => void;
      onJobLog: (cb: (data: unknown) => void) => () => void;
      onYtdlpStatus: (cb: (data: unknown) => void) => () => void;
      onWindowMaximized: (cb: (data: unknown) => void) => () => void;
    };
  }
}

// In a plain browser tab (e.g. opening the Vite dev URL directly) the
// preload bridge does not exist. Fail every call with an explanation
// instead of "Cannot read properties of undefined".
const bridge: Window["electronAPI"] =
  window.electronAPI ??
  new Proxy({} as Window["electronAPI"], {
    get: (_target, prop) => () => {
      throw new Error(
        `Fetchlane's desktop bridge is not available (window.electronAPI is missing; called "${String(prop)}"). ` +
          "This page only works inside the Fetchlane desktop window — run `pnpm dev` and use the Electron app, not a browser tab.",
      );
    },
  });

export const api = {
  probeUrl: (url: string) => bridge.probeUrl(url) as Promise<ExtractionResult>,
  enqueue: (spec: JobSpec) => bridge.enqueue(spec) as Promise<string>,
  retry: (id: string) => bridge.retry(id) as Promise<string>,
  pause: (id: string) => bridge.pause(id) as Promise<void>,
  pauseAll: () => bridge.pauseAll() as Promise<void>,
  reorderQueue: (ids: string[]) =>
    bridge.reorderQueue(ids) as Promise<string[]>,
  clearTerminalHistory: () =>
    bridge.clearTerminalHistory() as Promise<number>,
  setHistoryRetention: (days: 0 | 30 | 90) =>
    bridge.setHistoryRetention(days) as Promise<number>,
  resume: (id: string) => bridge.resume(id) as Promise<void>,
  cancel: (id: string) => bridge.cancel(id) as Promise<void>,
  remove: (id: string) => bridge.remove(id) as Promise<void>,
  listJobs: () => bridge.listJobs() as Promise<Job[]>,
  ytdlpStatus: () => bridge.ytdlpStatus() as Promise<YtdlpStatus>,
  ytdlpCheck: () => bridge.ytdlpCheck() as Promise<YtdlpStatus>,
  ytdlpUpdate: () => bridge.ytdlpUpdate() as Promise<YtdlpStatus>,
  ytdlpSetCustomPath: (path: string | null) =>
    bridge.ytdlpSetCustomPath(path) as Promise<YtdlpStatus>,
  ytdlpSetCookiesBrowser: (browser: string | null) =>
    bridge.ytdlpSetCookiesBrowser(browser) as Promise<void>,
  dependencyHealth: () =>
    bridge.dependencyHealth() as Promise<DependencyHealth>,
  storageCheck: (directory: string, requiredBytes: number | null = null) =>
    bridge.storageCheck(directory, requiredBytes) as Promise<StorageCheck>,
  clipboardReadUrl: () => bridge.clipboardReadUrl() as Promise<string | null>,
  clipboardWriteText: (value: string) =>
    bridge.clipboardWriteText(value) as Promise<void>,
  setDesktopNotifications: (enabled: boolean) =>
    bridge.setDesktopNotifications(enabled) as Promise<void>,
  setMaxConcurrent: (n: number) =>
    bridge.setMaxConcurrent(n) as Promise<void>,
  setUseDownloadArchive: (enabled: boolean) =>
    bridge.setUseDownloadArchive(enabled) as Promise<void>,
  setNetworkOptions: (opts: {
    rateLimit: string;
    retries: number;
    concurrentFragments: number;
    proxy: string;
  }) => bridge.setNetworkOptions(opts) as Promise<void>,
  getDownloadsDir: () => bridge.getDownloadsDir() as Promise<string>,
  showOpenDialog: (opts: unknown) => bridge.showOpenDialog(opts),
  openPath: (p: string) => bridge.openPath(p) as Promise<string | null>,
  showInFolder: (p: string) => bridge.showInFolder(p) as Promise<void>,
  settingsLoad: <T>() => bridge.settingsLoad() as Promise<T | null>,
  settingsSave: <T>(v: T) => bridge.settingsSave(v) as Promise<void>,
  presetsLoad: <T>() => bridge.presetsLoad() as Promise<T | null>,
  presetsSave: <T>(v: T) => bridge.presetsSave(v) as Promise<void>,
  windowMinimize: () => bridge.windowMinimize() as Promise<void>,
  windowToggleMaximize: () =>
    bridge.windowToggleMaximize() as Promise<boolean>,
  windowClose: () => bridge.windowClose() as Promise<void>,
  windowIsMaximized: () => bridge.windowIsMaximized() as Promise<boolean>,
  windowPlatform: () =>
    bridge.windowPlatform() as Promise<NodeJS.Platform>,
};

export type UnlistenFn = () => void;

export interface ProgressEvt {
  id: string;
  progress: Progress;
}
export interface StateEvt {
  id: string;
  state: JobState;
  error: string | null;
  outputFile: string | null;
  queuePosition: number | null;
  finishedAt: number | null;
}
export interface LogEvt {
  id: string;
  line: string;
}
export interface YtdlpStatusEvt extends YtdlpStatus {}

export const events = {
  onProgress: (cb: (e: ProgressEvt) => void): Promise<UnlistenFn> =>
    Promise.resolve(bridge.onJobProgress((data) => cb(data as ProgressEvt))),
  onState: (cb: (e: StateEvt) => void): Promise<UnlistenFn> =>
    Promise.resolve(bridge.onJobState((data) => cb(data as StateEvt))),
  onLog: (cb: (e: LogEvt) => void): Promise<UnlistenFn> =>
    Promise.resolve(bridge.onJobLog((data) => cb(data as LogEvt))),
  onYtdlpStatus: (cb: (e: YtdlpStatusEvt) => void): Promise<UnlistenFn> =>
    Promise.resolve(bridge.onYtdlpStatus((data) => cb(data as YtdlpStatusEvt))),
  onMaximized: (cb: (maximized: boolean) => void): UnlistenFn =>
    bridge.onWindowMaximized((data) => cb(data as boolean)),
};
