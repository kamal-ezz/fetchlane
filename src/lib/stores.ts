import { writable, get } from "svelte/store";
import { api, events } from "./api";
import type { Job, Preset, Settings, JobSpec, YtdlpStatus } from "./types";

// ──────────── Platform ────────────
export const platform = writable<NodeJS.Platform | null>(null);
export const ytdlpStatus = writable<YtdlpStatus>({
  info: null,
  phase: "idle",
  latestKnown: null,
  updateAvailable: false,
  updateSupported: true,
  message: "Loading yt-dlp status…",
  error: null,
  checkedAt: null,
});

// ──────────── Jobs ────────────
export const jobs = writable<Map<string, Job>>(new Map());

export async function initJobs() {
  const list = await api.listJobs();
  const m = new Map<string, Job>();
  for (const j of list) m.set(j.id, j);
  jobs.set(m);

  await events.onProgress(({ id, progress }) => {
    jobs.update((m) => {
      const j = m.get(id);
      if (j) {
        m.set(id, { ...j, progress });
      }
      return new Map(m);
    });
  });

  await events.onState(({ id, state, error, outputFile }) => {
    jobs.update((m) => {
      const j = m.get(id);
      if (j) {
        m.set(id, {
          ...j,
          state,
          error,
          outputFile: outputFile || j.outputFile,
        });
      }
      return new Map(m);
    });
  });

  await events.onLog(({ id, line }) => {
    jobs.update((m) => {
      const j = m.get(id);
      if (j) {
        m.set(id, { ...j, logTail: [...j.logTail.slice(-199), line] });
      }
      return new Map(m);
    });
  });
}

export async function initYtdlpStatus() {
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

export async function enqueueJob(spec: JobSpec) {
  const id = await api.enqueue(spec);
  addQueuedJob(id, spec);
  return id;
}

export async function retryJob(job: Job) {
  const id = await api.retry(job.id);
  addQueuedJob(id, { ...job.spec, extraArgs: [...job.spec.extraArgs] });
  return id;
}

function addQueuedJob(id: string, spec: JobSpec) {
  jobs.update((m) => {
    m.set(id, {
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
      queuePosition: null,
      createdAt: Date.now(),
      finishedAt: null,
    });
    return new Map(m);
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

export const settings = writable<Settings>({
  outputDir: "",
  maxConcurrent: 2,
  autoUpdateYtdlp: true,
  customYtdlpPath: null,
  cookiesFromBrowser: null,
  useDownloadArchive: false,
  rateLimit: "",
  retries: 10,
  concurrentFragments: 1,
  proxy: "",
});

export const presets = writable<Preset[]>(DEFAULT_PRESETS);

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

  settings.set({
    outputDir: stored?.outputDir || downloadsDir,
    maxConcurrent: stored?.maxConcurrent ?? 2,
    autoUpdateYtdlp: stored?.autoUpdateYtdlp ?? true,
    customYtdlpPath: stored?.customYtdlpPath ?? null,
    cookiesFromBrowser: stored?.cookiesFromBrowser ?? null,
    useDownloadArchive: stored?.useDownloadArchive ?? false,
    rateLimit: stored?.rateLimit ?? "",
    retries: stored?.retries ?? 10,
    concurrentFragments: stored?.concurrentFragments ?? 1,
    proxy: stored?.proxy ?? "",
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

  const s = get(settings);
  if (s.customYtdlpPath !== null) {
    ytdlpStatus.set(await api.ytdlpSetCustomPath(s.customYtdlpPath));
  }
  if (s.cookiesFromBrowser !== null) {
    await api.ytdlpSetCookiesBrowser(s.cookiesFromBrowser);
  }
}

export async function saveSettings(next: Settings) {
  settings.set(next);
  await api.settingsSave(next);
  ytdlpStatus.set(await api.ytdlpSetCustomPath(next.customYtdlpPath));
  await api.ytdlpSetCookiesBrowser(next.cookiesFromBrowser);
  await api.setMaxConcurrent(next.maxConcurrent);
  await api.setUseDownloadArchive(next.useDownloadArchive);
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
