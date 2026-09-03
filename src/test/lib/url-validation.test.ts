import { describe, expect, it } from "vitest";
import { httpUrlError, isHttpUrl } from "@/lib/url-validation";

describe("URL validation", () => {
  it.each(["https://example.com/video", "http://media.example/watch?id=42"])(
    "accepts public HTTP URL %s",
    (url) => {
      expect(isHttpUrl(url)).toBe(true);
      expect(httpUrlError(url)).toBeNull();
    },
  );

  it.each([
    "file:///tmp/video.mp4",
    "http://127.0.0.1/video",
    "https://user:secret@example.com/video",
  ])("rejects unsafe URL %s", (url) => {
    expect(isHttpUrl(url)).toBe(false);
    expect(httpUrlError(url)).toEqual(expect.any(String));
  });
});
