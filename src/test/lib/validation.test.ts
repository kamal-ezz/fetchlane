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
      proxy: " https://proxy.example:8443 ",
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toMatchObject({
      url: "https://example.com/video",
      outputDir: "/tmp/downloads",
      retries: 10,
      concurrentFragments: undefined,
      proxy: "https://proxy.example:8443",
    });
  });

  it.each([
    "socks5://proxy.example:1080",
    "https://proxy.example/path",
    "http://127.0.0.1:8080",
  ])("rejects unsupported proxy %s", (proxy) => {
    const result = jobFormSchema.safeParse({
      url: "https://example.com/video",
      outputDir: "/tmp/downloads",
      retries: "",
      concurrentFragments: "1",
      proxy,
    });

    expect(result.success).toBe(false);
  });
});

describe("settingsSchema", () => {
  it("accepts supported proxy protocols", () => {
    const result = settingsSchema.safeParse({
      outputDir: "/tmp/downloads",
      recentOutputDirs: ["/tmp/downloads"],
      maxConcurrent: 4,
      rateLimit: "5M",
      retries: 10,
      concurrentFragments: 1,
      proxy: "https://proxy.example.com:8443",
      desktopNotifications: true,
      historyRetentionDays: 30,
      sponsorblock: { action: "none", categories: [] },
      downloadQuality: { quality: "720", type: "webm" },
      cookiesBrowser: "firefox",
    });

    expect(result.success).toBe(true);
  });
});
