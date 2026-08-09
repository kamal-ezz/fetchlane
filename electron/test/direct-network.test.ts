import { describe, expect, it } from "vitest";
import {
  parseDirectProxyUrl,
  parseDirectRateLimit,
  supportsNativeDirectNetwork,
} from "../core/direct-network";

describe("native download network options", () => {
  it.each([
    ["", null],
    ["1", 1],
    ["1.5K", 1536],
    ["2mb", 2 * 1024 * 1024],
  ])("parses rate limit %j", (value, expected) => {
    expect(parseDirectRateLimit(value)).toBe(expected);
  });

  it.each(["0", "1KiB", "fast", "1M/s", "1e3"])(
    "rejects unsupported rate limit %j",
    (value) => {
      expect(() => parseDirectRateLimit(value)).toThrow();
    },
  );

  it("accepts HTTP proxies without discarding credentials", () => {
    expect(
      parseDirectProxyUrl("https://user:secret@proxy.example:8443")?.toString(),
    ).toBe("https://user:secret@proxy.example:8443/");
  });

  it.each([
    "http://proxy.example",
    "https://user:secret@proxy.example:8443",
    "socks5://proxy.example",
    "http://proxy.example/path",
    "http://proxy.example?mode=fast",
  ])("routes unsupported proxy %j away from the native engine", (proxy) => {
    expect(supportsNativeDirectNetwork("", proxy)).toBe(false);
  });
});
