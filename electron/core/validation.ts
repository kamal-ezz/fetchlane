import * as path from "path";
import {
  DEFAULT_NETWORK_OPTIONS,
  MAX_CONCURRENT_FRAGMENTS,
  MAX_NETWORK_RETRIES,
  type JobSpec,
  type NetworkOptions,
} from "../services/manager";

const ALLOWED_COOKIE_BROWSERS = new Set([
  "firefox",
  "chrome",
  "chromium",
  "brave",
  "edge",
  "opera",
  "vivaldi",
]);
const MAX_COLLECTION_TOTAL = 100_000;
const NETWORK_OPTION_KEYS = new Set([
  "rateLimit",
  "retries",
  "concurrentFragments",
  "proxy",
]);
const COLLECTION_KEYS = new Set(["sourceUrl", "title", "index", "total"]);
const MAX_EXTRA_ARG_COUNT = 256;
const MAX_EXTRA_ARG_LENGTH = 8 * 1024;
const MAX_EXTRA_ARGS_LENGTH = 128 * 1024;
const EXTRA_ARG_CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
const DISALLOWED_EXTRA_ARG_OPTIONS = new Set([
  "--exec",
  "--exec-before-download",
  "--config-locations",
  "--plugin-dirs",
  "--use-postprocessor",
  // Options that point yt-dlp at an arbitrary binary or feed argv to one.
  "--ffmpeg-location",
  "--downloader",
  "--external-downloader",
  "--downloader-args",
  "--external-downloader-args",
  // Fetchlane owns destinations, formats, and duplicate handling.
  "--download-archive",
  "--output",
  "-o",
  "--paths",
  "-P",
  // Reads arbitrary local files into the job.
  "--batch-file",
  "-a",
]);

/**
 * yt-dlp expands unambiguous abbreviations of long options ("--exe" runs
 * "--exec"), so any proper prefix of a disallowed long option must be
 * rejected too. Short options only match exactly.
 */
function isDisallowedExtraArgOption(optionName: string): boolean {
  if (DISALLOWED_EXTRA_ARG_OPTIONS.has(optionName)) return true;
  if (!optionName.startsWith("--") || optionName.length <= 2) return false;
  for (const disallowed of DISALLOWED_EXTRA_ARG_OPTIONS) {
    if (disallowed.startsWith(optionName)) return true;
  }
  return false;
}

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
  if (!Number.isInteger(value)) throw new Error(`${name} must be an integer`);
  if (value < 1 || value > max) {
    throw new Error(`${name} must be between 1 and ${max}`);
  }
  return value;
}

export function asNonNegativeInt(
  value: unknown,
  name: string,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${name} must be a number`);
  }
  if (!Number.isInteger(value)) throw new Error(`${name} must be an integer`);
  if (value < 0 || value > max) {
    throw new Error(`${name} must be between 0 and ${max}`);
  }
  return value;
}

export function asPath(value: unknown, name: string): string {
  const p = asString(value, name).trim();
  if (!p) throw new Error(`${name} is required`);
  if (!path.isAbsolute(p)) throw new Error(`${name} must be an absolute path`);
  return p;
}

function asNamedUrl(value: unknown, name: string): string {
  const url = asString(value, name).trim();
  if (!url) throw new Error(`${name} is required`);
  if (/[\x00-\x1f\x7f]/.test(url)) {
    throw new Error(`${name} contains control characters`);
  }
  return url;
}

function asHttpUrl(value: unknown, name: string): string {
  const url = asNamedUrl(value, name);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${name} must be a valid URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${name} must use http or https`);
  }
  return parsed.toString();
}

export function asUrl(value: unknown): string {
  return asNamedUrl(value, "url");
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

/** Validate user-supplied yt-dlp arguments before passing them to spawn. */
export function validateExtraArgs(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error("extraArgs must be an array");
  if (value.length > MAX_EXTRA_ARG_COUNT) {
    throw new Error(
      `extraArgs cannot contain more than ${MAX_EXTRA_ARG_COUNT} arguments`,
    );
  }

  let totalLength = 0;
  return value.map((item, index) => {
    const name = `extraArgs[${index}]`;
    const raw = asString(item, name);
    if (EXTRA_ARG_CONTROL_CHARACTERS.test(raw)) {
      throw new Error(`${name} contains control characters`);
    }
    if (raw.length > MAX_EXTRA_ARG_LENGTH) {
      throw new Error(
        `${name} exceeds the maximum length of ${MAX_EXTRA_ARG_LENGTH}`,
      );
    }

    totalLength += raw.length;
    if (totalLength > MAX_EXTRA_ARGS_LENGTH) {
      throw new Error(
        `extraArgs exceed the maximum total length of ${MAX_EXTRA_ARGS_LENGTH}`,
      );
    }

    const arg = raw.trim();
    if (!arg) throw new Error(`${name} cannot be empty`);
    const equalsIndex = arg.indexOf("=");
    const optionName = equalsIndex === -1 ? arg : arg.slice(0, equalsIndex);
    if (isDisallowedExtraArgOption(optionName)) {
      throw new Error(`${name} uses a disallowed yt-dlp option: ${optionName}`);
    }
    return arg;
  });
}

function rejectUnknownFields(
  raw: Record<string, unknown>,
  name: string,
  allowed: ReadonlySet<string>,
): void {
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) throw new Error(`${name}.${key} is not supported`);
  }
}

function validatePartialNetworkOptions(
  value: unknown,
): Partial<NetworkOptions> | null {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("networkOptions must be an object or null");
  }
  const raw = value as Record<string, unknown>;
  rejectUnknownFields(raw, "networkOptions", NETWORK_OPTION_KEYS);
  const result: Partial<NetworkOptions> = {};
  if (Object.prototype.hasOwnProperty.call(raw, "rateLimit")) {
    result.rateLimit = asString(raw.rateLimit, "networkOptions.rateLimit").trim();
  }
  if (Object.prototype.hasOwnProperty.call(raw, "retries")) {
    result.retries = asNonNegativeInt(
      raw.retries,
      "networkOptions.retries",
      100,
    );
  }
  if (Object.prototype.hasOwnProperty.call(raw, "concurrentFragments")) {
    result.concurrentFragments = asPositiveInt(
      raw.concurrentFragments,
      "networkOptions.concurrentFragments",
      16,
    );
  }
  if (Object.prototype.hasOwnProperty.call(raw, "proxy")) {
    result.proxy = asString(raw.proxy, "networkOptions.proxy").trim();
  }
  return result;
}

function validateCollection(value: unknown): {
  sourceUrl: string;
  title: string | null;
  index: number;
  total: number;
} | null {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("collection must be an object or null");
  }
  const raw = value as Record<string, unknown>;
  rejectUnknownFields(raw, "collection", COLLECTION_KEYS);
  const total = asPositiveInt(
    raw.total,
    "collection.total",
    MAX_COLLECTION_TOTAL,
  );
  const index = asPositiveInt(raw.index, "collection.index", total);
  return {
    sourceUrl: asHttpUrl(raw.sourceUrl, "collection.sourceUrl"),
    title: asOptionalString(raw.title, "collection.title"),
    index,
    total,
  };
}

export function validateJobSpec(value: unknown): JobSpec {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Job spec must be an object");
  }
  const raw = value as Record<string, unknown>;
  const spec: JobSpec = {
    url: asUrl(raw.url),
    format: asOptionalString(raw.format, "format"),
    outputTemplate: asOptionalString(raw.outputTemplate, "outputTemplate"),
    outputDir: asPath(raw.outputDir, "outputDir"),
    presetId: asOptionalString(raw.presetId, "presetId"),
    extraArgs: validateExtraArgs(raw.extraArgs ?? []),
    title: asOptionalString(raw.title, "title"),
    playlistItems: asPlaylistItems(raw.playlistItems),
  };
  if (raw.networkOptions !== undefined) {
    spec.networkOptions = validatePartialNetworkOptions(raw.networkOptions);
  }
  if (raw.collection !== undefined) {
    spec.collection = validateCollection(raw.collection);
  }
  return spec;
}

export function validateNetworkOptions(value: unknown): NetworkOptions {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Network options must be an object");
  }
  const raw = value as Record<string, unknown>;
  rejectUnknownFields(raw, "networkOptions", NETWORK_OPTION_KEYS);
  return {
    rateLimit: asString(
      raw.rateLimit === undefined ? DEFAULT_NETWORK_OPTIONS.rateLimit : raw.rateLimit,
      "rateLimit",
    ).trim(),
    retries: asNonNegativeInt(
      raw.retries === undefined ? DEFAULT_NETWORK_OPTIONS.retries : raw.retries,
      "retries",
      MAX_NETWORK_RETRIES,
    ),
    concurrentFragments: asPositiveInt(
      raw.concurrentFragments === undefined
        ? DEFAULT_NETWORK_OPTIONS.concurrentFragments
        : raw.concurrentFragments,
      "concurrentFragments",
      MAX_CONCURRENT_FRAGMENTS,
    ),
    proxy: asString(
      raw.proxy === undefined ? DEFAULT_NETWORK_OPTIONS.proxy : raw.proxy,
      "proxy",
    ).trim(),
  };
}
