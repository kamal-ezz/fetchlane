import { api } from "@/lib/api";
import { isHistoryRetentionDays, type Settings } from "@/lib/types";
import { applyHistoryRetention } from "@/stores/jobs";
import { initPresets, replacePresets } from "@/stores/presets";
import type { Preset } from "@/lib/types";
import { createStore } from "@/stores/store";

const LEGACY_STORAGE_KEY = "fetchlane-settings";
export const MAX_RECENT_OUTPUT_DIRS = 6;

export const settings = createStore<Settings>({
  outputDir: "",
  recentOutputDirs: [],
  maxConcurrent: 2,
  cookiesFromBrowser: null,
  rateLimit: "",
  retries: 10,
  concurrentFragments: 1,
  proxy: "",
  desktopNotifications: true,
  historyRetentionDays: 0,
  sponsorblock: { action: "none", categories: [] },
});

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

async function persist(next: Settings): Promise<void> {
  settings.set(next);
  await api.settingsSave(next);
}

export async function rememberOutputDir(dir: string): Promise<void> {
  const current = settings.getSnapshot();
  const recentOutputDirs = withRecentOutputDir(current.recentOutputDirs, dir);
  if (recentOutputDirs.join("\n") === current.recentOutputDirs.join("\n"))
    return;
  await persist({ ...current, recentOutputDirs });
}

export async function setDefaultOutputDir(dir: string): Promise<void> {
  const outputDir = dir.trim();
  if (!outputDir) return;
  const current = settings.getSnapshot();
  await persist({
    ...current,
    outputDir,
    recentOutputDirs: withRecentOutputDir(current.recentOutputDirs, outputDir),
  });
}

export async function initSettings(): Promise<void> {
  const downloadsDir = await api.getDownloadsDir();
  const stored = await loadSettings();
  const outputDir = stored?.outputDir || downloadsDir;
  settings.set({
    outputDir,
    recentOutputDirs: withRecentOutputDir(
      sanitizeRecentOutputDirs(stored?.recentOutputDirs),
      outputDir,
    ),
    maxConcurrent: stored?.maxConcurrent ?? 2,
    cookiesFromBrowser: stored?.cookiesFromBrowser ?? null,
    rateLimit: stored?.rateLimit ?? "",
    retries: stored?.retries ?? 10,
    concurrentFragments: stored?.concurrentFragments ?? 1,
    proxy: stored?.proxy ?? "",
    desktopNotifications: stored?.desktopNotifications ?? true,
    historyRetentionDays: validRetention(stored?.historyRetentionDays),
    sponsorblock: stored?.sponsorblock
      ? {
          action: stored.sponsorblock.action ?? "none",
          categories: Array.isArray(stored.sponsorblock.categories)
            ? stored.sponsorblock.categories
            : [],
        }
      : { action: "none", categories: [] },
  });

  await initPresets();
  const browser = settings.getSnapshot().cookiesFromBrowser;
  if (browser !== null) await api.ytdlpSetCookiesBrowser(browser);
}

async function loadSettings(): Promise<Settings | null> {
  let stored = await api.settingsLoad<Settings>();
  if (stored) return stored;
  const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
  if (!legacy) return null;
  try {
    stored = JSON.parse(legacy) as Settings;
    await api.settingsSave(stored);
  } catch {}
  localStorage.removeItem(LEGACY_STORAGE_KEY);
  return stored;
}

function validRetention(value: unknown): Settings["historyRetentionDays"] {
  return isHistoryRetentionDays(value) ? value : 0;
}

export async function savePreferences(
  incoming: Settings,
  nextPresets: Preset[],
): Promise<void> {
  const next = normalizedSettings(incoming);
  await api.preferencesSave(next, nextPresets);
  settings.set(next);
  replacePresets(nextPresets);
  await applySettings(next);
}

function normalizedSettings(incoming: Settings): Settings {
  return {
    ...incoming,
    recentOutputDirs: withRecentOutputDir(
      sanitizeRecentOutputDirs(incoming.recentOutputDirs),
      incoming.outputDir,
    ),
  };
}

async function applySettings(next: Settings): Promise<void> {
  await api.ytdlpSetCookiesBrowser(next.cookiesFromBrowser);
  await api.setMaxConcurrent(next.maxConcurrent);
  await api.setDesktopNotifications(next.desktopNotifications);
  await applyHistoryRetention(next.historyRetentionDays);
  await api.setNetworkOptions({
    rateLimit: next.rateLimit,
    retries: next.retries,
    concurrentFragments: next.concurrentFragments,
    proxy: next.proxy,
  });
}
