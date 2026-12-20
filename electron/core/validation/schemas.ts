import * as path from "node:path";
import * as z from "zod";
import {
  MAX_CONCURRENT_FRAGMENTS,
  MAX_NETWORK_RETRIES,
  DEFAULT_NETWORK_OPTIONS,
  type JobSpec,
} from "../../shared/job.types";
import {
  COOKIE_BROWSERS,
  DEFAULT_DOWNLOAD_QUALITY,
  DOWNLOAD_QUALITY_VALUES,
  DOWNLOAD_TYPE_VALUES,
  MAX_CONCURRENT_LIMIT,
  MAX_RECENT_OUTPUT_DIRS,
  SPONSORBLOCK_ACTIONS,
  SPONSORBLOCK_CATEGORIES,
  isHistoryRetentionDays,
  type HistoryRetentionDays,
  type Preferences,
} from "../../shared/preferences.types";
import { parseProxyUrl } from "../../shared/proxy-url";
import { validateExtraArgs } from "./extra-args";

// Everything the renderer sends over IPC is checked here. Errors name the
// field that failed, e.g. "settings.retries must be at most 100".
export function parse<T extends z.ZodType>(
  schema: T,
  value: unknown,
  name: string,
): z.output<T> {
  const result = schema.safeParse(value, { error: describeIssue });
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  const at = [name, ...issue.path].join(".");
  if (issue.code === "unrecognized_keys")
    throw new Error(`${at}.${issue.keys[0]} is not supported`);
  throw new Error(`${at} ${issue.message}`);
}

function describeIssue(issue: z.core.$ZodRawIssue): string {
  switch (issue.code) {
    case "invalid_type": {
      const type = issue.expected === "int" ? "integer" : issue.expected;
      return `must be ${/^[aeiou]/.test(type) ? "an" : "a"} ${type}`;
    }
    case "too_small":
      return issue.origin === "string"
        ? "is required"
        : `must be at least ${issue.minimum}`;
    case "too_big":
      return issue.origin === "string"
        ? `exceeds the maximum length of ${issue.maximum}`
        : issue.origin === "array"
          ? `cannot contain more than ${issue.maximum} items`
          : `must be at most ${issue.maximum}`;
    default:
      return "is not supported";
  }
}

const text = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[^\0]*$/, "cannot contain NUL bytes");

// Missing and empty strings are both stored as null.
const optionalText = (max: number) =>
  text(max)
    .nullish()
    .transform((value) => value || null);

export const int = (min: number, max: number) =>
  z.number().int().min(min).max(max);

export const jobId = z
  .string()
  .trim()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    "is not a valid job id",
  );

export const absolutePath = text(8 * 1024)
  .trim()
  .min(1)
  .refine((value) => path.isAbsolute(value), "must be an absolute path");

export const httpUrl = text(8 * 1024)
  .trim()
  .min(1)
  .regex(/^[^\x00-\x1f\x7f]*$/, "contains control characters")
  .transform((input, ctx) => {
    const url = URL.parse(input);
    const problem = !url
      ? "must be a valid URL"
      : url.protocol !== "http:" && url.protocol !== "https:"
        ? "must use http or https"
        : url.username || url.password
          ? "cannot contain a username or password"
          : null;
    if (problem) {
      ctx.addIssue({ code: "custom", message: problem });
      return z.NEVER;
    }
    return url!.toString();
  });

export const networkFields = {
  rateLimit: text(256).trim(),
  retries: int(0, MAX_NETWORK_RETRIES),
  concurrentFragments: int(1, MAX_CONCURRENT_FRAGMENTS),
  proxy: text(8 * 1024)
    .trim()
    .refine((value) => {
      try {
        parseProxyUrl(value);
        return true;
      } catch {
        return false;
      }
    }, "must be an HTTP or HTTPS proxy URL"),
};

const sponsorBlock = z.strictObject({
  action: z.enum(SPONSORBLOCK_ACTIONS),
  categories: z
    .array(z.enum(SPONSORBLOCK_CATEGORIES))
    .max(SPONSORBLOCK_CATEGORIES.length)
    .transform((categories) => [...new Set(categories)]),
});

const settingsSchema = z.strictObject({
  outputDir: absolutePath,
  recentOutputDirs: z
    .array(absolutePath)
    .max(
      MAX_RECENT_OUTPUT_DIRS,
      `cannot contain more than ${MAX_RECENT_OUTPUT_DIRS} paths`,
    ),
  maxConcurrent: int(1, MAX_CONCURRENT_LIMIT),
  rateLimit: networkFields.rateLimit.default(DEFAULT_NETWORK_OPTIONS.rateLimit),
  retries: networkFields.retries.default(DEFAULT_NETWORK_OPTIONS.retries),
  concurrentFragments: networkFields.concurrentFragments.default(
    DEFAULT_NETWORK_OPTIONS.concurrentFragments,
  ),
  proxy: networkFields.proxy.default(DEFAULT_NETWORK_OPTIONS.proxy),
  desktopNotifications: z.boolean(),
  backgroundMode: z.boolean().default(true),
  preventSleep: z.boolean().default(true),
  historyRetentionDays: z.custom<HistoryRetentionDays>(isHistoryRetentionDays),
  sponsorblock: sponsorBlock,
  downloadQuality: z
    .strictObject({
      quality: z.enum(DOWNLOAD_QUALITY_VALUES),
      type: z.enum(DOWNLOAD_TYPE_VALUES),
    })
    .default(DEFAULT_DOWNLOAD_QUALITY),
  cookiesBrowser: z.enum(["", ...COOKIE_BROWSERS]).default(""),
});

const MAX_COLLECTION_TOTAL = 100_000;

const jobSpecSchema = z.strictObject({
  url: httpUrl,
  format: optionalText(8 * 1024),
  outputTemplate: optionalText(8 * 1024),
  outputDir: absolutePath,
  // The allowlist throws its own descriptive errors.
  extraArgs: z
    .array(z.unknown())
    .nullish()
    .transform((value) => validateExtraArgs(value ?? [])),
  title: optionalText(4 * 1024),
  playlistItems: text(16 * 1024)
    .trim()
    .regex(/^(\d+(-\d+)?(,\d+(-\d+)?)*)?$/, "must look like 1-5,7,10-15")
    .nullish()
    .transform((value) => value || null),
  sourcePage: httpUrl.optional(),
  referer: httpUrl.nullish().transform((value) => value ?? undefined),
  networkOptions: z.strictObject(networkFields).partial().nullish(),
  collection: z
    .strictObject({
      sourceUrl: httpUrl,
      title: optionalText(4 * 1024),
      index: z.number().int().min(1),
      total: int(1, MAX_COLLECTION_TOTAL),
    })
    .refine((collection) => collection.index <= collection.total, {
      message: "must not be past the end of the collection",
      path: ["index"],
    })
    .nullish(),
  sponsorblock: sponsorBlock.nullish().transform((value) => value ?? undefined),
});

export function validateSettings(value: unknown): Preferences {
  return parse(settingsSchema, value, "settings");
}

export function validateJobSpec(value: unknown): JobSpec {
  return parse(jobSpecSchema, value, "jobSpec");
}

export const asId = (value: unknown) => parse(jobId, value, "id");
export const asUrl = (value: unknown) => parse(httpUrl, value, "url");
export const asPath = (value: unknown, name: string) =>
  parse(absolutePath, value, name);
export const asBoolean = (value: unknown, name: string) =>
  parse(z.boolean(), value, name);
export const asPositiveInt = (value: unknown, name: string, max: number) =>
  parse(int(1, max), value, name);
