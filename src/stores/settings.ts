import { api } from "@/lib/api";
import {
  DEFAULT_DOWNLOAD_QUALITY,
  DEFAULT_MAX_CONCURRENT,
  DEFAULT_NETWORK_OPTIONS,
  MAX_RECENT_OUTPUT_DIRS,
  type Settings,
} from "@/lib/types";
import { invalidateHistory } from "@/stores/jobs";
import { createStore } from "@/stores/store";

export { MAX_RECENT_OUTPUT_DIRS };

const DEFAULT_SETTINGS: Settings = {
  outputDir: "",
  recentOutputDirs: [],
  maxConcurrent: DEFAULT_MAX_CONCURRENT,
  ...DEFAULT_NETWORK_OPTIONS,
  desktopNotifications: true,
  backgroundMode: true,
  preventSleep: true,
  historyRetentionDays: 0,
  sponsorblock: { action: "none", categories: [] },
  downloadQuality: DEFAULT_DOWNLOAD_QUALITY,
  cookiesBrowser: "",
};

export const incognitoMode = createStore(false);

export const settings = createStore(DEFAULT_SETTINGS);

export function withRecentOutputDir(list: string[], dir: string): string[] {
  const trimmed = dir.trim();
  if (!trimmed) return list;
  return [trimmed, ...list.filter((entry) => entry !== trimmed)].slice(
    0,
    MAX_RECENT_OUTPUT_DIRS,
  );
}

function sanitizeRecentOutputDirs(value: string[]): string[] {
  const dirs = value.map((entry) => entry.trim()).filter(Boolean);
  return [...new Set(dirs)].slice(0, MAX_RECENT_OUTPUT_DIRS);
}

async function persist(next: Settings): Promise<void> {
  settings.replace(next);
  await api.settingsSave(next);
}

export async function rememberOutputDir(dir: string): Promise<void> {
  if (incognitoMode.getState()) return;
  const current = settings.getState();
  const recentOutputDirs = withRecentOutputDir(current.recentOutputDirs, dir);
  if (recentOutputDirs.join("\n") === current.recentOutputDirs.join("\n"))
    return;
  await persist({ ...current, recentOutputDirs });
}

export async function setDefaultOutputDir(dir: string): Promise<void> {
  const outputDir = dir.trim();
  if (!outputDir) return;
  const current = settings.getState();
  await persist({
    ...current,
    outputDir,
    recentOutputDirs: withRecentOutputDir(current.recentOutputDirs, outputDir),
  });
}

// The next download offers the quality used last.
export async function rememberDownloadQuality(
  downloadQuality: Settings["downloadQuality"],
): Promise<void> {
  const current = settings.getState();
  if (
    current.downloadQuality.quality === downloadQuality.quality &&
    current.downloadQuality.type === downloadQuality.type
  )
    return;
  await persist({ ...current, downloadQuality });
}

export async function initSettings(): Promise<void> {
  const [downloadsDir, stored] = await Promise.all([
    api.getDownloadsDir(),
    api.settingsLoad(),
  ]);
  settings.replace(
    normalizedSettings(
      stored ?? { ...DEFAULT_SETTINGS, outputDir: downloadsDir },
    ),
  );
}

export async function savePreferences(incoming: Settings): Promise<void> {
  const next = normalizedSettings(incoming);
  await api.preferencesSave(next);
  settings.replace(next);
  if (next.historyRetentionDays > 0) invalidateHistory();
}

function normalizedSettings(incoming: Settings): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...incoming,
    recentOutputDirs: withRecentOutputDir(
      sanitizeRecentOutputDirs(incoming.recentOutputDirs),
      incoming.outputDir,
    ),
  };
}
