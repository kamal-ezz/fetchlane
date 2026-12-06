import * as z from "zod";
import {
  COOKIE_BROWSERS,
  DOWNLOAD_QUALITY_VALUES,
  DOWNLOAD_TYPE_VALUES,
  MAX_CONCURRENT_FRAGMENTS,
  MAX_CONCURRENT_LIMIT,
  MAX_NETWORK_RETRIES,
  SPONSORBLOCK_ACTIONS,
  SPONSORBLOCK_CATEGORIES,
  isHistoryRetentionDays,
  type HistoryRetentionDays,
} from "@/lib/types";
import { httpUrlError } from "@/lib/url-validation";
import { isBlockedHostname } from "@shared/host-security";
import { parseProxyUrl } from "@shared/proxy-url";

export const absolutePathPattern = /^(?:[a-zA-Z]:[\\/]|[\\/]{1,2})/;

export const httpUrlSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    const error = httpUrlError(value);
    if (error) ctx.addIssue({ code: "custom", message: error });
  });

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
    try {
      const proxy = parseProxyUrl(value);
      return proxy === null || !isBlockedHostname(proxy.hostname);
    } catch {
      return false;
    }
  }, "Use a public HTTP or HTTPS proxy URL without a path, query, or fragment.");

export const jobFormSchema = z.object({
  url: httpUrlSchema,
  outputDir: absolutePathSchema,
  retries: optionalIntegerInput(
    0,
    MAX_NETWORK_RETRIES,
    `Use a whole number from 0 to ${MAX_NETWORK_RETRIES}.`,
  ),
  concurrentFragments: optionalIntegerInput(
    1,
    MAX_CONCURRENT_FRAGMENTS,
    `Use a whole number from 1 to ${MAX_CONCURRENT_FRAGMENTS}.`,
  ),
  proxy: proxySchema,
});

export const settingsSchema = z.object({
  outputDir: absolutePathSchema,
  recentOutputDirs: z.array(absolutePathSchema),
  maxConcurrent: z.number().int().min(1).max(MAX_CONCURRENT_LIMIT),
  rateLimit: z.string(),
  retries: z.number().int().min(0).max(MAX_NETWORK_RETRIES),
  concurrentFragments: z.number().int().min(1).max(MAX_CONCURRENT_FRAGMENTS),
  proxy: proxySchema,
  desktopNotifications: z.boolean(),
  backgroundMode: z.boolean().optional(),
  preventSleep: z.boolean().optional(),
  historyRetentionDays: z.custom<HistoryRetentionDays>(isHistoryRetentionDays),
  sponsorblock: z.object({
    action: z.enum(SPONSORBLOCK_ACTIONS),
    categories: z.array(z.enum(SPONSORBLOCK_CATEGORIES)),
  }),
  downloadQuality: z.object({
    quality: z.enum(DOWNLOAD_QUALITY_VALUES),
    type: z.enum(DOWNLOAD_TYPE_VALUES),
  }),
  cookiesBrowser: z.enum(["", ...COOKIE_BROWSERS]),
});

export const jobSpecSchema = z.looseObject({
  url: httpUrlSchema,
  outputDir: absolutePathSchema,
  networkOptions: settingsSchema
    .pick({
      rateLimit: true,
      retries: true,
      concurrentFragments: true,
      proxy: true,
    })
    .partial()
    .nullish(),
});
