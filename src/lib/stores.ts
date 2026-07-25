import { useSyncExternalStore } from "react";
import { api, events } from "./api";
import { errorMessage } from "./format";
import type {
  DependencyHealth,
  Job,
  Preset,
  Settings,
  JobSpec,
  StorageCheck,
  YtdlpStatus,
} from "./types";

export interface Store<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
  set(value: T): void;
  update(fn: (value: T) => T): void;
}

function createStore<T>(initialValue: T): Store<T> {
  let value = initialValue;
  const listeners = new Set<() => void>();

  const getSnapshot = () => value;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const set = (next: T) => {
    if (Object.is(value, next)) return;
    value = next;
    for (const listener of [...listeners]) listener();
  };
  const update = (fn: (value: T) => T) => set(fn(value));

  return { getSnapshot, subscribe, set, update };
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}

// ──────────── Platform ────────────
export const platform = createStore<NodeJS.Platform | null>(null);
export const ytdlpStatus = createStore<YtdlpStatus>({
  info: null,
  phase: "idle",
  latestKnown: null,
  updateAvailable: false,
  updateSupported: true,
  message: "Loading yt-dlp status…",
  error: null,
  checkedAt: null,
});

export const ffmpegHealth = createStore<DependencyHealth>({
  name: "ffmpeg",
  status: "checking",
  phase: "checking",
  version: null,
  path: null,
  message: "Checking FFmpeg…",
  installationGuidance: "",
  error: null,
});

export async function refreshDependencyHealth(): Promise<DependencyHealth> {
  const previous = ffmpegHealth.getSnapshot();
  ffmpegHealth.set({
    ...previous,
    status: "checking",
    phase: "checking",
    message: "Checking FFmpeg…",
    error: null,
  });
  try {
    const next = await api.dependencyHealth();
    ffmpegHealth.set(next);
    return next;
  } catch (error) {
    const next: DependencyHealth = {
      ...previous,
      status: "error",
      phase: "error",
      message: "Fetchlane could not check FFmpeg.",
      error: errorMessage(error),
    };
    ffmpegHealth.set(next);
    return next;
  }
}

// ──────────── Jobs ────────────
export const jobs = createStore<Map<string, Job>>(new Map());

let jobsInitPromise: Promise<void> | null = null;

export function initJobs(): Promise<void> {
  if (!jobsInitPromise) {
    jobsInitPromise = initializeJobs().catch((error: unknown) => {
      jobsInitPromise = null;
      throw error;
    });
  }
  return jobsInitPromise;
}

function patchJob(id: string, patch: Partial<Job> | ((job: Job) => Job)): void {
  jobs.update((current) => {
    const job = current.get(id);
    if (!job) return current;
    const next = new Map(current);
    next.set(id, typeof patch === "function" ? patch(job) : { ...job, ...patch });
    return next;
  });
}

async function initializeJobs(): Promise<void> {
  const list = await api.listJobs();
  const m = new Map<string, Job>();
  for (const j of list) m.set(j.id, j);
  jobs.set(m);

  const unlisten: Array<() => void> = [];
  try {
    unlisten.push(
      await events.onProgress(({ id, progress }) => {
        patchJob(id, { progress });
      }),
    );

    unlisten.push(
      await events.onState(
        ({ id, state, error, outputFile, queuePosition, finishedAt }) => {
          patchJob(id, (job) => ({
            ...job,
            state,
            error,
            outputFile: outputFile || job.outputFile,
            queuePosition,
            finishedAt,
          }));
        },
      ),
    );

    unlisten.push(
      await events.onLog(({ id, line }) => {
        patchJob(id, (job) => ({
          ...job,
          logTail: [...job.logTail.slice(-199), line],
        }));
      }),
    );
  } catch (error) {
    for (const stopListening of unlisten) stopListening();
    throw error;
  }
}

let ytdlpStatusInitPromise: Promise<void> | null = null;

export function initYtdlpStatus(): Promise<void> {
  if (!ytdlpStatusInitPromise) {
    ytdlpStatusInitPromise = initializeYtdlpStatus().catch((error: unknown) => {
      ytdlpStatusInitPromise = null;
      throw error;
    });
  }
  return ytdlpStatusInitPromise;
}

async function initializeYtdlpStatus(): Promise<void> {
  ytdlpStatus.set(await api.ytdlpStatus());
  await events.onYtdlpStatus((next) => {
    ytdlpStatus.set(next);
  });
}

export async function checkYtdlp() {
  const next = await api.ytdlpCheck();
  ytdlpStatus.set(next);
  return next;
}

export async function updateYtdlp() {
  const next = await api.ytdlpUpdate();
  ytdlpStatus.set(next);
  return next;
}

export async function removeJob(id: string) {
  await api.remove(id);
  jobs.update((m) => {
    if (!m.has(id)) return m;
    const next = new Map(m);
    next.delete(id);
    return next;
  });
}

export async function reorderJobs(ids: string[]): Promise<string[]> {
  const orderedIds = await api.reorderQueue(ids);
  const positions = new Map(orderedIds.map((id, index) => [id, index]));
  jobs.update((current) => {
    const next = new Map(current);
    for (const [id, position] of positions) {
      const job = next.get(id);
      if (job) next.set(id, { ...job, queuePosition: position });
    }
    return next;
  });
  return orderedIds;
}

export async function clearTerminalHistory(): Promise<number> {
  const removed = await api.clearTerminalHistory();
  jobs.update((current) => {
    const next = new Map(current);
    for (const [id, job] of next) {
      if (["completed", "failed", "cancelled"].includes(job.state)) {
        next.delete(id);
      }
    }
    return next;
  });
  return removed;
}

async function applyHistoryRetention(days: 0 | 30 | 90): Promise<void> {
  await api.setHistoryRetention(days);
  if (days === 0) return;
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  jobs.update((current) => {
    const next = new Map(current);
    for (const [id, job] of next) {
      if (
        ["completed", "failed", "cancelled"].includes(job.state) &&
        job.finishedAt !== null &&
        job.finishedAt < cutoff
      ) {
        next.delete(id);
      }
    }
    return next;
  });
}

const STORAGE_CHECK_TTL_MS = 5_000;
const storageCheckCache = new Map<
  string,
  { checkedAt: number; result: StorageCheck }
>();

export async function checkJobStorage(
  outputDir: string,
  requiredBytes: number | null = null,
): Promise<StorageCheck> {
  const cacheKey = `${outputDir}\0${requiredBytes ?? "unknown"}`;
  const cached = storageCheckCache.get(cacheKey);
  if (cached && Date.now() - cached.checkedAt < STORAGE_CHECK_TTL_MS) {
    return cached.result;
  }
  const result = await api.storageCheck(outputDir, requiredBytes);
  if (result.status !== "error") {
    storageCheckCache.set(cacheKey, { checkedAt: Date.now(), result });
  } else {
    storageCheckCache.delete(cacheKey);
  }
  return result;
}

export async function enqueueJob(
  spec: JobSpec,
  requiredBytes: number | null = null,
) {
  const storage = await checkJobStorage(spec.outputDir, requiredBytes);
  if (storage.status === "error") throw new Error(storage.message);
  const currentSettings = settings.getSnapshot();
  const resolvedSpec: JobSpec = {
    ...spec,
    networkOptions: {
      rateLimit: currentSettings.rateLimit,
      retries: currentSettings.retries,
      concurrentFragments: currentSettings.concurrentFragments,
      proxy: currentSettings.proxy,
      ...(spec.networkOptions ?? {}),
    },
    collection: spec.collection ?? null,
  };
  const id = await api.enqueue(resolvedSpec);
  addQueuedJob(id, resolvedSpec);
  return id;
}

export async function retryJob(job: Job) {
  const storage = await checkJobStorage(job.spec.outputDir);
  if (storage.status === "error") throw new Error(storage.message);
  const id = await api.retry(job.id);
  addQueuedJob(id, { ...job.spec, extraArgs: [...job.spec.extraArgs] });
  return id;
}

function addQueuedJob(id: string, spec: JobSpec) {
  jobs.update((m) => {
    const next = new Map(m);
    const queuePosition = [...m.values()].filter(
      (job) => job.state === "queued" && job.queuePosition !== null,
    ).length;
    next.set(id, {
      id,
      spec,
      state: "queued",
      progress: {
        downloadedBytes: null,
        totalBytes: null,
        totalBytesEstimate: null,
        speedBps: null,
        etaSeconds: null,
        percent: null,
      },
      error: null,
      logTail: [],
      outputFile: null,
      queuePosition,
      createdAt: Date.now(),
      finishedAt: null,
    });
    return next;
  });
}

// ──────────── Persistent settings & presets ────────────
const SETTINGS_KEY = "fetchlane-settings";
const PRESETS_KEY = "fetchlane-presets";

const NO_SUBS = { mode: "none" as const, langs: "en" };
const NO_SB = { action: "none" as const, categories: [] };
const NO_PP = {
  embedMetadata: false,
  embedThumbnail: false,
  embedChapters: false,
  writeThumbnail: false,
  writeInfoJson: false,
  splitChapters: false,
  recodeVideo: null,
};

const DEFAULT_PRESETS: Preset[] = [
  {
    id: "best-1080p",
    name: "Best ≤1080p mp4",
    format: "bv*[height<=1080]+ba/b[height<=1080]",
    outputDir: null,
    outputTemplate: "%(title)s [%(id)s].%(ext)s",
    extraArgs: ["--merge-output-format", "mp4"],
    subtitles: { ...NO_SUBS },
    sponsorblock: { ...NO_SB, categories: [] },
    postprocessing: { ...NO_PP },
  },
  {
    id: "best-480p",
    name: "Best ≤480p mp4",
    format: "bv*[height<=480]+ba/b[height<=480]",
    outputDir: null,
    outputTemplate: "%(title)s [%(id)s].%(ext)s",
    extraArgs: ["--merge-output-format", "mp4"],
    subtitles: { ...NO_SUBS },
    sponsorblock: { ...NO_SB, categories: [] },
    postprocessing: { ...NO_PP },
  },
  {
    id: "best-360p",
    name: "Best ≤360p mp4",
    format: "bv*[height<=360]+ba/b[height<=360]",
    outputDir: null,
    outputTemplate: "%(title)s [%(id)s].%(ext)s",
    extraArgs: ["--merge-output-format", "mp4"],
    subtitles: { ...NO_SUBS },
    sponsorblock: { ...NO_SB, categories: [] },
    postprocessing: { ...NO_PP },
  },
  {
    id: "audio-mp3",
    name: "Audio (mp3)",
    format: "bestaudio/best",
    outputDir: null,
    outputTemplate: "%(title)s.%(ext)s",
    extraArgs: ["-x", "--audio-format", "mp3", "--audio-quality", "0"],
    subtitles: { ...NO_SUBS },
    sponsorblock: { ...NO_SB, categories: [] },
    postprocessing: { ...NO_PP },
  },
  {
    id: "best",
    name: "Best available",
    format: "bv*+ba/b",
    outputDir: null,
    outputTemplate: "%(title)s [%(id)s].%(ext)s",
    extraArgs: [],
    subtitles: { ...NO_SUBS },
    sponsorblock: { ...NO_SB, categories: [] },
    postprocessing: { ...NO_PP },
  },
];

function normalizePreset(p: Partial<Preset> & { id: string; name: string }): Preset {
  return {
    id: p.id,
    name: p.name,
    format: p.format ?? "bv*+ba/b",
    outputDir: p.outputDir ?? null,
    outputTemplate: p.outputTemplate ?? null,
    extraArgs: Array.isArray(p.extraArgs) ? p.extraArgs : [],
    subtitles: p.subtitles
      ? { mode: p.subtitles.mode ?? "none", langs: p.subtitles.langs ?? "en" }
      : { ...NO_SUBS },
    sponsorblock: p.sponsorblock
      ? {
          action: p.sponsorblock.action ?? "none",
          categories: Array.isArray(p.sponsorblock.categories)
            ? p.sponsorblock.categories
            : [],
        }
      : { ...NO_SB, categories: [] },
    postprocessing: p.postprocessing
      ? { ...NO_PP, ...p.postprocessing }
      : { ...NO_PP },
  };
}

function mergeDefaultPresets(stored: Preset[]): Preset[] {
  const existing = new Set(stored.map((p) => p.id));
  return [
    ...stored,
    ...DEFAULT_PRESETS.filter((p) => !existing.has(p.id)),
  ];
}

export const settings = createStore<Settings>({
  outputDir: "",
  recentOutputDirs: [],
  maxConcurrent: 2,
  autoUpdateYtdlp: true,
  customYtdlpPath: null,
  cookiesFromBrowser: null,
  useDownloadArchive: false,
  rateLimit: "",
  retries: 10,
  concurrentFragments: 1,
  proxy: "",
  desktopNotifications: true,
  detectClipboardUrls: false,
  historyRetentionDays: 0,
});

export const presets = createStore<Preset[]>(DEFAULT_PRESETS);

export const MAX_RECENT_OUTPUT_DIRS = 6;

/** Most-recent-first list with `dir` promoted to the front and no duplicates. */
export function withRecentOutputDir(list: string[], dir: string): string[] {
  const trimmed = dir.trim();
  if (!trimmed) return list;
  return [trimmed, ...list.filter((entry) => entry !== trimmed)].slice(
    0,
    MAX_RECENT_OUTPUT_DIRS,
  );
}

function sanitizeRecentOutputDirs(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const dirs: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    dirs.push(trimmed);
  }
  return dirs.slice(0, MAX_RECENT_OUTPUT_DIRS);
}

/**
 * Folder changes only touch the settings blob, so they skip the IPC fan-out
 * that saveSettings does for yt-dlp, queue, and network options.
 */
async function persistSettings(next: Settings) {
  settings.set(next);
  await api.settingsSave(next);
}

/** Record a folder as recently used without changing the default. */
export async function rememberOutputDir(dir: string) {
  const current = settings.getSnapshot();
  const recentOutputDirs = withRecentOutputDir(current.recentOutputDirs, dir);
  if (recentOutputDirs.join("\n") === current.recentOutputDirs.join("\n")) {
    return;
  }
  await persistSettings({ ...current, recentOutputDirs });
}

/** Change the folder new downloads default to. */
export async function setDefaultOutputDir(dir: string) {
  const trimmed = dir.trim();
  if (!trimmed) return;
  const current = settings.getSnapshot();
  await persistSettings({
    ...current,
    outputDir: trimmed,
    recentOutputDirs: withRecentOutputDir(current.recentOutputDirs, trimmed),
  });
}

export async function initSettings() {
  const downloadsDir = await api.getDownloadsDir();

  let stored = await api.settingsLoad<Settings>();

  // One-time migration from localStorage → SQLite.
  if (!stored) {
    const legacyRaw = localStorage.getItem(SETTINGS_KEY);
    if (legacyRaw) {
      try {
        stored = JSON.parse(legacyRaw) as Settings;
        await api.settingsSave(stored);
      } catch {
        /* ignore corrupt legacy value */
      }
      localStorage.removeItem(SETTINGS_KEY);
    }
  }

  const initialOutputDir = stored?.outputDir || downloadsDir;
  settings.set({
    outputDir: initialOutputDir,
    recentOutputDirs: withRecentOutputDir(
      sanitizeRecentOutputDirs(stored?.recentOutputDirs),
      initialOutputDir,
    ),
    maxConcurrent: stored?.maxConcurrent ?? 2,
    autoUpdateYtdlp: stored?.autoUpdateYtdlp ?? true,
    customYtdlpPath: stored?.customYtdlpPath ?? null,
    cookiesFromBrowser: stored?.cookiesFromBrowser ?? null,
    useDownloadArchive: stored?.useDownloadArchive ?? false,
    rateLimit: stored?.rateLimit ?? "",
    retries: stored?.retries ?? 10,
    concurrentFragments: stored?.concurrentFragments ?? 1,
    proxy: stored?.proxy ?? "",
    desktopNotifications: stored?.desktopNotifications ?? true,
    detectClipboardUrls: stored?.detectClipboardUrls ?? false,
    historyRetentionDays:
      stored?.historyRetentionDays === 30 || stored?.historyRetentionDays === 90
        ? stored.historyRetentionDays
        : 0,
  });

  let storedPresets = await api.presetsLoad<Preset[]>();
  if (!storedPresets) {
    const legacyPresetsRaw = localStorage.getItem(PRESETS_KEY);
    if (legacyPresetsRaw) {
      try {
        storedPresets = JSON.parse(legacyPresetsRaw) as Preset[];
        await api.presetsSave(storedPresets);
      } catch {
        /* ignore */
      }
      localStorage.removeItem(PRESETS_KEY);
    }
  }
  if (storedPresets && storedPresets.length) {
    const mergedPresets = mergeDefaultPresets(storedPresets.map(normalizePreset));
    presets.set(mergedPresets);
    if (mergedPresets.length !== storedPresets.length) {
      await api.presetsSave(mergedPresets);
    }
  }

  const s = settings.getSnapshot();
  if (s.customYtdlpPath !== null) {
    ytdlpStatus.set(await api.ytdlpSetCustomPath(s.customYtdlpPath));
  }
  if (s.cookiesFromBrowser !== null) {
    await api.ytdlpSetCookiesBrowser(s.cookiesFromBrowser);
  }
}

export async function saveSettings(incoming: Settings) {
  const next: Settings = {
    ...incoming,
    recentOutputDirs: withRecentOutputDir(
      sanitizeRecentOutputDirs(incoming.recentOutputDirs),
      incoming.outputDir,
    ),
  };
  settings.set(next);
  await api.settingsSave(next);
  ytdlpStatus.set(await api.ytdlpSetCustomPath(next.customYtdlpPath));
  await api.ytdlpSetCookiesBrowser(next.cookiesFromBrowser);
  await api.setMaxConcurrent(next.maxConcurrent);
  await api.setUseDownloadArchive(next.useDownloadArchive);
  await api.setDesktopNotifications(next.desktopNotifications);
  await applyHistoryRetention(next.historyRetentionDays);
  await api.setNetworkOptions({
    rateLimit: next.rateLimit,
    retries: next.retries,
    concurrentFragments: next.concurrentFragments,
    proxy: next.proxy,
  });
}

export async function savePresets(next: Preset[]) {
  presets.set(next);
  await api.presetsSave(next);
}
