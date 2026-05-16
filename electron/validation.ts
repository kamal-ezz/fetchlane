import * as path from "path";
import type { JobSpec, NetworkOptions } from "./manager";

const ALLOWED_COOKIE_BROWSERS = new Set([
  "firefox",
  "chrome",
  "chromium",
  "brave",
  "edge",
  "opera",
  "vivaldi",
]);

export function asString(value: unknown, name: string): string {
  if (typeof value !== "string") throw new Error(`${name} must be a string`);
  if (value.includes("\0")) throw new Error(`${name} cannot contain NUL bytes`);
  return value;
}

export function asOptionalString(value: unknown, name: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  return asString(value, name);
}

export function asId(value: unknown): string {
  const id = asString(value, "id").trim();
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("id is not a valid job id");
  return id;
}

export function asBrowser(value: unknown): string | null {
  const browser = asOptionalString(value, "browser");
  if (browser !== null && !ALLOWED_COOKIE_BROWSERS.has(browser)) {
    throw new Error(`Unsupported browser: ${browser}`);
  }
  return browser;
}

export function asPositiveInt(value: unknown, name: string, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${name} must be a number`);
  }
  const n = Math.floor(value);
  if (n < 1 || n > max) throw new Error(`${name} must be between 1 and ${max}`);
  return n;
}

export function asNonNegativeInt(
  value: unknown,
  name: string,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${name} must be a number`);
  }
  const n = Math.floor(value);
  if (n < 0 || n > max) throw new Error(`${name} must be between 0 and ${max}`);
  return n;
}

export function asPath(value: unknown, name: string): string {
  const p = asString(value, name).trim();
  if (!p) throw new Error(`${name} is required`);
  if (!path.isAbsolute(p)) throw new Error(`${name} must be an absolute path`);
  return p;
}

export function asUrl(value: unknown): string {
  const url = asString(value, "url").trim();
  if (!url) throw new Error("url is required");
  if (/[\x00-\x1f\x7f]/.test(url)) throw new Error("url contains control characters");
  return url;
}

export function asPlaylistItems(value: unknown): string | null {
  const range = asOptionalString(value, "playlistItems");
  if (range === null) return null;
  const trimmed = range.trim();
  if (!trimmed) return null;
  if (!/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(trimmed)) {
    throw new Error("playlistItems must look like 1-5,7,10-15");
  }
  return trimmed;
}

export function asStringArray(value: unknown, name: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${name} must be an array`);
  return value.map((item, index) => {
    const s = asString(item, `${name}[${index}]`).trim();
    if (!s) throw new Error(`${name}[${index}] cannot be empty`);
    if (/[\x00]/.test(s)) throw new Error(`${name}[${index}] contains NUL bytes`);
    return s;
  });
}

export function validateJobSpec(value: unknown): JobSpec {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Job spec must be an object");
  }
  const raw = value as Record<string, unknown>;
  return {
    url: asUrl(raw.url),
    format: asOptionalString(raw.format, "format"),
    outputTemplate: asOptionalString(raw.outputTemplate, "outputTemplate"),
    outputDir: asPath(raw.outputDir, "outputDir"),
    presetId: asOptionalString(raw.presetId, "presetId"),
    extraArgs: asStringArray(raw.extraArgs ?? [], "extraArgs"),
    title: asOptionalString(raw.title, "title"),
    playlistItems: asPlaylistItems(raw.playlistItems),
  };
}

export function validateNetworkOptions(value: unknown): NetworkOptions {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Network options must be an object");
  }
  const raw = value as Record<string, unknown>;
  return {
    rateLimit: asString(raw.rateLimit ?? "", "rateLimit").trim(),
    retries: asNonNegativeInt(raw.retries ?? 10, "retries", 100),
    concurrentFragments: asPositiveInt(
      raw.concurrentFragments ?? 1,
      "concurrentFragments",
      16,
    ),
    proxy: asString(raw.proxy ?? "", "proxy").trim(),
  };
}
