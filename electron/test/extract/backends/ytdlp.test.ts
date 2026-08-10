import { describe, expect, it } from "vitest";
import {
  classifyYtdlpError,
  YtdlpProbeBackend,
} from "../../../extract/backends/ytdlp";

function classify(message: string) {
  const failure = classifyYtdlpError(new Error(`yt-dlp failed: ${message}`));
  return { message: failure.message, capability: failure.capability };
}

describe("classifyYtdlpError", () => {
  it("explains DRM without suggesting a bypass", () => {
    const result = classify("This video is DRM protected with Widevine");
    expect(result.capability.kind).toBe("drm");
    expect(result.message).toContain("DRM");
    expect(result.capability.reason).toContain("does not bypass");
  });

  it("suggests the built-in browser for authentication failures", () => {
    const result = classify(
      "Sign in to confirm your age. Use --cookies-from-browser",
    );
    expect(result.capability.kind).toBe("auth");
    expect(result.capability.reason).toContain("Fetchlane’s browser");
  });

  it("distinguishes geographic restrictions", () => {
    const result = classify("This video is not available in your country");
    expect(result.capability.kind).toBe("blocked");
    expect(result.message).toContain("region");
  });

  it("provides retry guidance for rate limits", () => {
    const result = classify("HTTP Error 429: Too Many Requests");
    expect(result.capability.kind).toBe("blocked");
    expect(result.capability.reason).toContain("try again");
  });

  it("distinguishes connectivity problems", () => {
    const result = classify("Connection reset by peer");
    expect(result.capability.kind).toBe("blocked");
    expect(result.message).toContain("reach the site");
  });

  it("reports removed media separately from unsupported sites", () => {
    const result = classify(
      "ERROR: Video unavailable. This video has been removed",
    );
    expect(result.capability.kind).toBe("unsupported");
    expect(result.message).toContain("removed");
  });

  it("reports explicitly unsupported URLs", () => {
    const result = classify("Unsupported URL: https://example.com/page");
    expect(result.capability.kind).toBe("unsupported");
    expect(result.message).toContain("not currently supported");
  });
});

describe("YtdlpProbeBackend", () => {
  const backend = new YtdlpProbeBackend({} as never);

  it.each([
    "https://www.youtube.com/watch?v=abc",
    "https://youtu.be/abc",
    "https://music.youtube.com/watch?v=abc",
    "https://www.youtube-nocookie.com/embed/abc",
  ])("handles YouTube URLs: %s", (url) => {
    expect(backend.canHandle(new URL(url))).toBe(true);
  });

  it.each([
    "https://x.com/alice/status/123",
    "https://youtube.com.example.com/watch?v=abc",
    "https://example.com/video",
  ])("declines non-YouTube URLs: %s", (url) => {
    expect(backend.canHandle(new URL(url))).toBe(false);
  });
});
