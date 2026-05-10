import type {
  Job,
  JobSpec,
  ProbeResult,
  Progress,
  YtdlpInfo,
  JobState,
} from "./types";

declare global {
  interface Window {
    electronAPI: {
      invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
      on: (channel: string, cb: (...args: unknown[]) => void) => () => void;
    };
  }
}

const { invoke, on } = window.electronAPI;

export const api = {
  probeUrl: (url: string) => invoke("probe-url", url) as Promise<ProbeResult>,
  enqueue: (spec: JobSpec) => invoke("enqueue", spec) as Promise<string>,
  pause: (id: string) => invoke("pause", id) as Promise<void>,
  resume: (id: string) => invoke("resume", id) as Promise<void>,
  cancel: (id: string) => invoke("cancel", id) as Promise<void>,
  remove: (id: string) => invoke("remove", id) as Promise<void>,
  listJobs: () => invoke("list-jobs") as Promise<Job[]>,
  ytdlpStatus: () => invoke("ytdlp-status") as Promise<YtdlpInfo>,
  ytdlpCheckUpdate: () => invoke("ytdlp-check-update") as Promise<YtdlpInfo>,
  ytdlpSetCustomPath: (path: string | null) =>
    invoke("ytdlp-set-custom-path", path) as Promise<YtdlpInfo>,
  ytdlpSetCookiesBrowser: (browser: string | null) =>
    invoke("ytdlp-set-cookies-browser", browser) as Promise<void>,
  setMaxConcurrent: (n: number) =>
    invoke("set-max-concurrent", n) as Promise<void>,
  setUseDownloadArchive: (enabled: boolean) =>
    invoke("set-use-download-archive", enabled) as Promise<void>,
  setNetworkOptions: (opts: {
    rateLimit: string;
    retries: number;
    concurrentFragments: number;
    proxy: string;
  }) => invoke("set-network-options", opts) as Promise<void>,
  openPath: (p: string) => invoke("open-path", p) as Promise<string | null>,
  showInFolder: (p: string) => invoke("show-in-folder", p) as Promise<void>,
  settingsLoad: <T>() => invoke("settings-load") as Promise<T | null>,
  settingsSave: <T>(v: T) => invoke("settings-save", v) as Promise<void>,
  presetsLoad: <T>() => invoke("presets-load") as Promise<T | null>,
  presetsSave: <T>(v: T) => invoke("presets-save", v) as Promise<void>,
  windowMinimize: () => invoke("window-minimize") as Promise<void>,
  windowToggleMaximize: () =>
    invoke("window-toggle-maximize") as Promise<boolean>,
  windowClose: () => invoke("window-close") as Promise<void>,
  windowIsMaximized: () => invoke("window-is-maximized") as Promise<boolean>,
  windowPlatform: () =>
    invoke("window-platform") as Promise<NodeJS.Platform>,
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
}
export interface LogEvt {
  id: string;
  line: string;
}

export const events = {
  onProgress: (cb: (e: ProgressEvt) => void): Promise<UnlistenFn> =>
    Promise.resolve(on("job://progress", (data) => cb(data as ProgressEvt))),
  onState: (cb: (e: StateEvt) => void): Promise<UnlistenFn> =>
    Promise.resolve(on("job://state", (data) => cb(data as StateEvt))),
  onLog: (cb: (e: LogEvt) => void): Promise<UnlistenFn> =>
    Promise.resolve(on("job://log", (data) => cb(data as LogEvt))),
  onMaximized: (cb: (maximized: boolean) => void): UnlistenFn =>
    on("window://maximized", (data) => cb(data as boolean)),
};
