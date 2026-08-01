import {
  asBrowser,
  asPath,
  asPositiveInt,
  asRecord,
  asString,
  rejectUnknownFields,
} from "./primitives";
import { validateNetworkOptions } from "./network";

const SETTINGS_KEYS = new Set([
  "outputDir",
  "recentOutputDirs",
  "maxConcurrent",
  "cookiesFromBrowser",
  "rateLimit",
  "retries",
  "concurrentFragments",
  "proxy",
  "desktopNotifications",
  "historyRetentionDays",
]);
const RETENTION_DAYS = new Set([0, 7, 30, 90, 180, 365]);

export interface ValidatedSettings {
  outputDir: string;
  recentOutputDirs: string[];
  maxConcurrent: number;
  cookiesFromBrowser: string | null;
  rateLimit: string;
  retries: number;
  concurrentFragments: number;
  proxy: string;
  desktopNotifications: boolean;
  historyRetentionDays: number;
}

export function validateSettings(value: unknown): ValidatedSettings {
  const record = asRecord(value, "settings");
  rejectUnknownFields(record, "settings", SETTINGS_KEYS);
  if (!Array.isArray(record.recentOutputDirs)) {
    throw new Error("settings.recentOutputDirs must be an array");
  }
  if (record.recentOutputDirs.length > 6) {
    throw new Error("settings.recentOutputDirs cannot contain more than 6 paths");
  }
  const outputDir = limitedPath(record.outputDir, "settings.outputDir");
  const recentOutputDirs = record.recentOutputDirs.map((path, index) =>
    limitedPath(path, `settings.recentOutputDirs[${index}]`),
  );
  const network = validateNetworkOptions({
    rateLimit: record.rateLimit,
    retries: record.retries,
    concurrentFragments: record.concurrentFragments,
    proxy: record.proxy,
  });
  if (typeof record.desktopNotifications !== "boolean") {
    throw new Error("settings.desktopNotifications must be a boolean");
  }
  if (
    typeof record.historyRetentionDays !== "number" ||
    !RETENTION_DAYS.has(record.historyRetentionDays)
  ) {
    throw new Error("settings.historyRetentionDays is not supported");
  }
  return {
    outputDir,
    recentOutputDirs,
    maxConcurrent: asPositiveInt(record.maxConcurrent, "settings.maxConcurrent", 16),
    cookiesFromBrowser: asBrowser(record.cookiesFromBrowser),
    ...network,
    desktopNotifications: record.desktopNotifications,
    historyRetentionDays: record.historyRetentionDays,
  };
}

function limitedPath(value: unknown, name: string): string {
  const path = asString(value, name);
  if (path.length > 8 * 1024) throw new Error(`${name} is too long`);
  return asPath(path, name);
}
