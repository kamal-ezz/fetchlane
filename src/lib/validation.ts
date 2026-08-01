import { z } from "zod";

const absolutePathPattern = /^(?:[a-zA-Z]:[\\/]|[\\/]{1,2})/;

export const httpUrlSchema = z
  .string()
  .trim()
  .url("Enter a complete HTTP or HTTPS URL.")
  .refine(
    (value) => {
      try {
        const protocol = new URL(value).protocol;
        return protocol === "http:" || protocol === "https:";
      } catch {
        return false;
      }
    },
    "Enter a complete HTTP or HTTPS URL.",
  );

export const absolutePathSchema = z
  .string()
  .trim()
  .min(1, "Choose an output folder.")
  .refine(
    (value) => absolutePathPattern.test(value),
    "Use an absolute folder path.",
  );

export const optionalIntegerInput = (min: number, max: number, message: string) =>
  z
    .string()
    .trim()
    .refine(
      (value) =>
        !value || (Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max),
      message,
    )
    .transform((value) => (value ? Number(value) : undefined));

export const proxySchema = z
  .string()
  .trim()
  .refine(
    (value) => {
      if (!value) return true;
      try {
        const parsed = new URL(value);
        return (
          Boolean(parsed.hostname) &&
          ["http:", "https:", "socks4:", "socks4a:", "socks5:", "socks5h:"].includes(
            parsed.protocol,
          )
        );
      } catch {
        return false;
      }
    },
    "Use an HTTP, HTTPS, SOCKS4, or SOCKS5 proxy URL.",
  );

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
  cookiesFromBrowser: z
    .enum(["firefox", "chrome", "chromium", "brave", "edge", "opera", "vivaldi"])
    .nullable(),
  rateLimit: z.string(),
  retries: z.number().int().min(0).max(100),
  concurrentFragments: z.number().int().min(1).max(16),
  proxy: proxySchema,
  desktopNotifications: z.boolean(),
  historyRetentionDays: z.union([
    z.literal(0),
    z.literal(7),
    z.literal(30),
    z.literal(90),
    z.literal(180),
    z.literal(365),
  ]),
});

/** Boundary validation used by every queue entry, including retries and batch jobs. */
export const jobSpecSchema = z
  .object({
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
  })
  .passthrough();
