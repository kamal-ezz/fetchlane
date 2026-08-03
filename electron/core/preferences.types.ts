export const HISTORY_RETENTION_DAYS = [0, 7, 30, 90, 180, 365] as const;

export type HistoryRetentionDays = (typeof HISTORY_RETENTION_DAYS)[number];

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

export const COOKIE_BROWSERS = [
  "firefox",
  "chrome",
  "chromium",
  "brave",
  "edge",
  "opera",
  "vivaldi",
] as const;

export type CookieBrowser = (typeof COOKIE_BROWSERS)[number];

export interface Preferences {
  outputDir: string;
  recentOutputDirs: string[];
  maxConcurrent: number;
  cookiesFromBrowser: CookieBrowser | null;
  rateLimit: string;
  retries: number;
  concurrentFragments: number;
  proxy: string;
  desktopNotifications: boolean;
  historyRetentionDays: HistoryRetentionDays;
  sponsorblock: SponsorBlockConfig;
}

export function isHistoryRetentionDays(
  value: unknown,
): value is HistoryRetentionDays {
  return (HISTORY_RETENTION_DAYS as readonly unknown[]).includes(value);
}

export function isCookieBrowser(value: unknown): value is CookieBrowser {
  return (COOKIE_BROWSERS as readonly unknown[]).includes(value);
}
