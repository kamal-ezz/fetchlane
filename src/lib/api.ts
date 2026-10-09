import type {
  Job,
  JobSpec,
  ExtractionResult,
  Progress,
  StorageCheck,
  JobState,
} from "@/lib/types";

declare global {
  interface Window {
    electronAPI: {
      probeUrl: (url: string) => Promise<unknown>;
      loadThumbnail: (url: string) => Promise<unknown>;
      enqueue: (spec: JobSpec) => Promise<unknown>;
      enqueueMany: (specs: JobSpec[]) => Promise<unknown>;
      pause: (id: string) => Promise<unknown>;
      pauseAll: () => Promise<unknown>;
      reorderQueue: (ids: string[]) => Promise<unknown>;
      clearTerminalHistory: () => Promise<unknown>;
      setHistoryRetention: (days: number) => Promise<unknown>;
      retry: (id: string) => Promise<unknown>;
      resume: (id: string) => Promise<unknown>;
      cancel: (id: string) => Promise<unknown>;
      remove: (id: string) => Promise<unknown>;
      openJobLog: (id: string) => Promise<unknown>;
      historyPage: (
        query: string,
        offset: number,
        limit: number,
      ) => Promise<unknown>;
      completedDuplicateCounts: (specs: JobSpec[]) => Promise<unknown>;
      listJobs: () => Promise<unknown>;
      storageCheck: (
        directory: string,
        requiredBytes: number | null,
      ) => Promise<unknown>;
      clipboardWriteText: (value: string) => Promise<unknown>;
      setDesktopNotifications: (enabled: boolean) => Promise<unknown>;
      setMaxConcurrent: (n: number) => Promise<unknown>;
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
      chooseExecutable: (id: string, reset: boolean) => Promise<unknown>;
      openDataFolder: () => Promise<unknown>;
      restartApp: () => Promise<unknown>;
      runtimeInfo: () => Promise<unknown>;
      settingsSave: (value: unknown) => Promise<unknown>;
      presetsLoad: () => Promise<unknown>;
      presetsSave: (value: unknown) => Promise<unknown>;
      preferencesSave: (
        settings: unknown,
        presets: unknown,
      ) => Promise<unknown>;
      windowMinimize: () => Promise<unknown>;
      windowToggleMaximize: () => Promise<unknown>;
      windowClose: () => Promise<unknown>;
      windowIsMaximized: () => Promise<unknown>;
      windowPlatform: () => Promise<unknown>;
      onJobProgress: (cb: (data: unknown) => void) => () => void;
      onJobsAdded: (cb: (data: unknown) => void) => () => void;
      onJobState: (cb: (data: unknown) => void) => () => void;
      onJobPositions: (cb: (data: unknown) => void) => () => void;
      onJobLog: (cb: (data: unknown) => void) => () => void;
      onWindowMaximized: (cb: (data: unknown) => void) => () => void;
    };
  }
}

const bridge: Window["electronAPI"] =
  window.electronAPI ??
  new Proxy({} as Window["electronAPI"], {
    get: (_target, prop) => () => {
      throw new Error(
        `Fetchlane's desktop bridge is not available (window.electronAPI is missing; called "${String(prop)}"). ` +
          "This page only works inside the Fetchlane desktop window — run `bun run dev` and use the Electron app, not a browser tab.",
      );
    },
  });

export const api = {
  probeUrl: (url: string) => bridge.probeUrl(url) as Promise<ExtractionResult>,
  loadThumbnail: (url: string) => bridge.loadThumbnail(url) as Promise<string>,
  enqueue: (spec: JobSpec) => bridge.enqueue(spec) as Promise<string>,
  enqueueMany: (specs: JobSpec[]) =>
    bridge.enqueueMany(specs) as Promise<string[]>,
  pause: (id: string) => bridge.pause(id) as Promise<void>,
  pauseAll: () => bridge.pauseAll() as Promise<void>,
  reorderQueue: (ids: string[]) =>
    bridge.reorderQueue(ids) as Promise<string[]>,
  clearTerminalHistory: () => bridge.clearTerminalHistory() as Promise<number>,
  setHistoryRetention: (days: 0 | 7 | 30 | 90 | 180 | 365) =>
    bridge.setHistoryRetention(days) as Promise<number>,
  retry: (id: string) => bridge.retry(id) as Promise<void>,
  resume: (id: string) => bridge.resume(id) as Promise<void>,
  cancel: (id: string) => bridge.cancel(id) as Promise<void>,
  remove: (id: string) => bridge.remove(id) as Promise<void>,
  openJobLog: (id: string) => bridge.openJobLog(id) as Promise<string | null>,
  historyPage: (query: string, offset: number, limit = 25) =>
    bridge.historyPage(query, offset, limit) as Promise<
      import("../../electron/services/db").HistoryPage
    >,
  completedDuplicateCounts: (specs: JobSpec[]) =>
    bridge.completedDuplicateCounts(specs) as Promise<number[]>,
  listJobs: () => bridge.listJobs() as Promise<Job[]>,
  storageCheck: (directory: string, requiredBytes: number | null = null) =>
    bridge.storageCheck(directory, requiredBytes) as Promise<StorageCheck>,
  clipboardWriteText: (value: string) =>
    bridge.clipboardWriteText(value) as Promise<void>,
  setDesktopNotifications: (enabled: boolean) =>
    bridge.setDesktopNotifications(enabled) as Promise<void>,
  setMaxConcurrent: (n: number) => bridge.setMaxConcurrent(n) as Promise<void>,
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
  chooseExecutable: (id: string, reset = false) =>
    bridge.chooseExecutable(id, reset) as Promise<
      import("@/lib/types").RuntimeInfo
    >,
  openDataFolder: () => bridge.openDataFolder() as Promise<string>,
  restartApp: () => bridge.restartApp() as Promise<void>,
  runtimeInfo: () =>
    bridge.runtimeInfo() as Promise<import("@/lib/types").RuntimeInfo>,
  settingsSave: <T>(v: T) => bridge.settingsSave(v) as Promise<void>,
  presetsLoad: <T>() => bridge.presetsLoad() as Promise<T | null>,
  presetsSave: <T>(v: T) => bridge.presetsSave(v) as Promise<void>,
  preferencesSave: <S, P>(settings: S, presets: P) =>
    bridge.preferencesSave(settings, presets) as Promise<void>,
  windowMinimize: () => bridge.windowMinimize() as Promise<void>,
  windowToggleMaximize: () => bridge.windowToggleMaximize() as Promise<boolean>,
  windowClose: () => bridge.windowClose() as Promise<void>,
  windowIsMaximized: () => bridge.windowIsMaximized() as Promise<boolean>,
  windowPlatform: () => bridge.windowPlatform() as Promise<NodeJS.Platform>,
};

export type UnlistenFn = () => void;

export interface ProgressEvt {
  id: string;
  progress: Progress;
}
export interface AddedEvt {
  jobs: Job[];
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
  logs: Array<{ id: string; lines: string[] }>;
}
export interface PositionsEvt {
  positions: Array<[string, number | null]>;
}
export const events = {
  onAdded: (cb: (event: AddedEvt) => void): UnlistenFn =>
    bridge.onJobsAdded((data) => cb(data as AddedEvt)),
  onProgress: (cb: (e: ProgressEvt) => void): UnlistenFn =>
    bridge.onJobProgress((data) => cb(data as ProgressEvt)),
  onState: (cb: (e: StateEvt) => void): UnlistenFn =>
    bridge.onJobState((data) => cb(data as StateEvt)),
  onPositions: (cb: (e: PositionsEvt) => void): UnlistenFn =>
    bridge.onJobPositions((data) => cb(data as PositionsEvt)),
  onLog: (cb: (e: LogEvt) => void): UnlistenFn =>
    bridge.onJobLog((data) => cb(data as LogEvt)),
  onMaximized: (cb: (maximized: boolean) => void): UnlistenFn =>
    bridge.onWindowMaximized((data) => cb(data as boolean)),
};
