import { z } from "zod";
import {
  COOKIE_BROWSERS,
  HISTORY_RETENTION_DAYS,
  SPONSORBLOCK_ACTIONS,
  SPONSORBLOCK_CATEGORIES,
  isHistoryRetentionDays,
} from "../../electron/core/preferences.types";
import { isBlockedHostname } from "../../electron/core/host-security";

const absolutePathPattern = /^(?:[a-zA-Z]:[\\/]|[\\/]{1,2})/;

export const httpUrlSchema = z
  .string()
  .trim()
  .refine((value) => {
    try {
      const protocol = new URL(value).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }, "Enter a complete HTTP or HTTPS URL.")
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return (
        !parsed.username &&
        !parsed.password &&
        value.length <= 8 * 1024 &&
        !isBlockedHostname(parsed.hostname)
      );
    } catch {
      return false;
    }
  }, "Use a public URL. Local, private-network, and credential-bearing URLs are blocked.");

const absolutePathSchema = z
  .string()
  .trim()
  .min(1, "Choose an output folder.")
  .refine(
    (value) => absolutePathPattern.test(value),
    "Use an absolute folder path.",
  );

const optionalIntegerInput = (min: number, max: number, message: string) =>
  z
    .string()
    .trim()
    .refine(
      (value) =>
        !value ||
        (Number.isInteger(Number(value)) &&
          Number(value) >= min &&
          Number(value) <= max),
      message,
    )
    .transform((value) => (value ? Number(value) : undefined));

const proxySchema = z
  .string()
  .trim()
  .refine((value) => {
    if (!value) return true;
    try {
      const parsed = new URL(value);
      return (
        Boolean(parsed.hostname) &&
        [
          "http:",
          "https:",
          "socks4:",
          "socks4a:",
          "socks5:",
          "socks5h:",
        ].includes(parsed.protocol) &&
        !isBlockedHostname(parsed.hostname)
      );
    } catch {
      return false;
    }
  }, "Use a public HTTP, HTTPS, or SOCKS proxy URL. Local proxies are blocked.");

export const jobFormSchema = z.object({
  url: httpUrlSchema,
  outputDir: absolutePathSchema,
  retries: optionalIntegerInput(0, 100, "Use a whole number from 0 to 100."),
  concurrentFragments: optionalIntegerInput(
    1,
    16,
    "Use a whole number from 1 to 16.",
  ),
  proxy: proxySchema,
});

export const settingsSchema = z.object({
  outputDir: absolutePathSchema,
  recentOutputDirs: z.array(absolutePathSchema),
  maxConcurrent: z.number().int().min(1).max(16),
  cookiesFromBrowser: z.enum(COOKIE_BROWSERS).nullable(),
  rateLimit: z.string(),
  retries: z.number().int().min(0).max(100),
  concurrentFragments: z.number().int().min(1).max(16),
  proxy: proxySchema,
  desktopNotifications: z.boolean(),
  historyRetentionDays: z.number().refine(isHistoryRetentionDays),
  sponsorblock: z.object({
    action: z.enum(SPONSORBLOCK_ACTIONS),
    categories: z.array(z.enum(SPONSORBLOCK_CATEGORIES)),
  }),
});

export const jobSpecSchema = z.looseObject({
  url: httpUrlSchema,
  outputDir: absolutePathSchema,
  networkOptions: z
    .object({
      rateLimit: z.string().optional(),
      retries: z.number().int().min(0).max(100).optional(),
      concurrentFragments: z.number().int().min(1).max(16).optional(),
      proxy: proxySchema.optional(),
    })
    .nullable()
    .optional(),
});

export function isHttpUrl(value: string): boolean {
  return httpUrlSchema.safeParse(value).success;
}
