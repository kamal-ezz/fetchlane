import { describe, expect, it } from "vitest";
import { classifyYtdlpError } from "../../extract/classify-ytdlp";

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

  it("explains that authentication cookies are unavailable", () => {
    const result = classify(
      "Sign in to confirm your age. Use --cookies-from-browser",
    );
    expect(result.capability.kind).toBe("auth");
    expect(result.capability.reason).toContain("Browser sign-in");
  });

  it("distinguishes geographic restrictions", () => {
    const result = classify("This video is not available in your country");
    expect(result.capability.kind).toBe("blocked");
    expect(result.message).toContain("region");
  });

  it.each([
    [
      "HTTP Error 403: Forbidden",
      "Request denied (HTTP 403)",
      "original video page",
    ],
    [
      "HTTP Error 407: Proxy Authentication Required",
      "Proxy authentication required",
      "Settings → Network",
    ],
    ["CAPTCHA required", "Browser verification required", "browser"],
    ["Rate limited", "Too many requests", "wait"],
  ])("explains %s", (message, title, hint) => {
    const { capability } = classify(message);
    expect(capability).toMatchObject({ kind: "blocked", title });
    expect(capability.reason).toContain(hint);
  });

  it("provides retry guidance for rate limits", () => {
    const result = classify("HTTP Error 429: Too Many Requests");
    expect(result.capability.kind).toBe("blocked");
    expect(result.capability.title).toContain("HTTP 429");
    expect(result.capability.reason).toContain("try again");
    expect(result.capability.reason).not.toContain("proxy");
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
