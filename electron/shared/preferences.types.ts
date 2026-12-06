export const MAX_CONCURRENT_LIMIT = 16;
export const DEFAULT_MAX_CONCURRENT = 2;
export const MAX_RECENT_OUTPUT_DIRS = 6;
const DAY_MS = 24 * 60 * 60 * 1000;

const HISTORY_RETENTION_DAYS = [0, 7, 30, 90, 180, 365] as const;

export type HistoryRetentionDays = (typeof HISTORY_RETENTION_DAYS)[number];

export function retentionCutoffMs(days: number, now = Date.now()): number {
  return now - days * DAY_MS;
}

export const SPONSORBLOCK_ACTIONS = ["none", "mark", "remove"] as const;

export type SponsorBlockAction = (typeof SPONSORBLOCK_ACTIONS)[number];

export const SPONSORBLOCK_CATEGORIES = [
  "sponsor",
  "intro",
  "outro",
  "selfpromo",
  "interaction",
  "preview",
  "music_offtopic",
  "filler",
] as const;

export type SponsorBlockCategory = (typeof SPONSORBLOCK_CATEGORIES)[number];

export interface SponsorBlockConfig {
  action: SponsorBlockAction;
  categories: SponsorBlockCategory[];
}

export const DOWNLOAD_QUALITY_VALUES = [
  "best",
  "2160",
  "1440",
  "1080",
  "720",
  "480",
  "360",
  "audio",
] as const;
export const DOWNLOAD_TYPE_VALUES = [
  "mp4",
  "webm",
  "source",
  "mp3",
  "m4a",
] as const;

export interface DownloadQualityOptions {
  quality: (typeof DOWNLOAD_QUALITY_VALUES)[number];
  type: (typeof DOWNLOAD_TYPE_VALUES)[number];
}

export const DEFAULT_DOWNLOAD_QUALITY: DownloadQualityOptions = {
  quality: "1080",
  type: "mp4",
};

// Browsers yt-dlp can read sign-in cookies from.
export const COOKIE_BROWSERS = [
  "firefox",
  "chrome",
  "chromium",
  "brave",
  "edge",
  "opera",
  "vivaldi",
  "safari",
] as const;
export type CookieBrowser = (typeof COOKIE_BROWSERS)[number];

export interface Preferences {
  outputDir: string;
  recentOutputDirs: string[];
  maxConcurrent: number;
  rateLimit: string;
  retries: number;
  concurrentFragments: number;
  proxy: string;
  desktopNotifications: boolean;
  backgroundMode?: boolean;
  preventSleep?: boolean;
  historyRetentionDays: HistoryRetentionDays;
  sponsorblock: SponsorBlockConfig;
  // The quality last used, offered first for the next download.
  downloadQuality: DownloadQualityOptions;
  // Sites see you as signed in through this browser's cookies; "" for none.
  cookiesBrowser: CookieBrowser | "";
}

export function isHistoryRetentionDays(
  value: unknown,
): value is HistoryRetentionDays {
  return (HISTORY_RETENTION_DAYS as readonly unknown[]).includes(value);
}
