import { describe, expect, it } from "vitest";
import { httpUrlSchema, jobFormSchema, settingsSchema } from "@/lib/validation";

describe("httpUrlSchema", () => {
  it.each([
    "http://localhost/video",
    "http://127.0.0.1/video",
    "http://10.0.0.1/video",
    "http://169.254.169.254/latest/meta-data",
    "http://192.168.1.2/video",
    "http://device.local/video",
    "https://user:secret@example.com/video",
  ])("rejects unsafe probe URL %s", (url) => {
    expect(httpUrlSchema.safeParse(url).success).toBe(false);
  });

  it("accepts a normal public web URL", () => {
    expect(httpUrlSchema.safeParse("https://example.com/video").success).toBe(
      true,
    );
  });
});

describe("jobFormSchema", () => {
  it("validates and parses optional numeric controls once", () => {
    const result = jobFormSchema.safeParse({
      url: " https://example.com/video ",
      outputDir: " /tmp/downloads ",
      retries: "10",
      concurrentFragments: "",
      proxy: " socks5://proxy.example:1080 ",
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toMatchObject({
      url: "https://example.com/video",
      outputDir: "/tmp/downloads",
      retries: 10,
      concurrentFragments: undefined,
      proxy: "socks5://proxy.example:1080",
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
      sponsorblock: { action: "none", categories: [] },
    });

    expect(result.success).toBe(true);
  });
});
