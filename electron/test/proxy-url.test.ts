import { describe, expect, it } from "vitest";
import { parseProxyUrl } from "../shared/proxy-url";

describe("proxy parsing", () => {
  it("accepts HTTP proxies without discarding credentials", () => {
    expect(
      parseProxyUrl("https://user:secret@proxy.example:8443")?.toString(),
    ).toBe("https://user:secret@proxy.example:8443/");
  });

  it.each([
    "http://proxy.example/path",
    "http://proxy.example?mode=fast",
    "socks5://proxy.example",
  ])("rejects unsupported proxy %j", (proxy) => {
    expect(() => parseProxyUrl(proxy)).toThrow(/unsupported proxy/);
  });

  it("treats an empty proxy as unset", () => {
    expect(parseProxyUrl("  ")).toBeNull();
  });
});
