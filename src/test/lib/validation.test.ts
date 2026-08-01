import { describe, expect, it } from "vitest";
import { jobFormSchema, settingsSchema } from "@/lib/validation";

describe("jobFormSchema", () => {
  it("validates and parses optional numeric controls once", () => {
    const result = jobFormSchema.safeParse({
      url: " https://example.com/video ",
      outputDir: " /tmp/downloads ",
      retries: "10",
      concurrentFragments: "",
      proxy: " socks5://127.0.0.1:1080 ",
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toMatchObject({
      url: "https://example.com/video",
      outputDir: "/tmp/downloads",
      retries: 10,
      concurrentFragments: undefined,
      proxy: "socks5://127.0.0.1:1080",
    });
  });

  it("rejects malformed proxy endpoints", () => {
    const result = jobFormSchema.safeParse({
      url: "https://example.com/video",
      outputDir: "/tmp/downloads",
      retries: "",
      concurrentFragments: "1",
      proxy: "socks5://",
    });

    expect(result.success).toBe(false);
  });
});

describe("settingsSchema", () => {
  it("accepts only supported browser cookies and proxy protocols", () => {
    const result = settingsSchema.safeParse({
      outputDir: "/tmp/downloads",
      recentOutputDirs: ["/tmp/downloads"],
      maxConcurrent: 4,
      cookiesFromBrowser: "firefox",
      rateLimit: "5M",
      retries: 10,
      concurrentFragments: 1,
      proxy: "https://proxy.example.com:8443",
      desktopNotifications: true,
      historyRetentionDays: 30,
    });

    expect(result.success).toBe(true);
  });
});
