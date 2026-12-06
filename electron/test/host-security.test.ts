import { describe, expect, it } from "vitest";
import { isBlockedHostname, isPublicIpAddress } from "../shared/host-security";
import { httpUrlSchema } from "../../src/lib/validation";
import { parseProbeUrl } from "../core/url-security";

const BLOCKED_HOSTS = [
  "localhost",
  "intranet",
  "printer.local",
  "db.internal",
  "router.home.arpa",
  "10.0.0.5",
  "127.0.0.1",
  "169.254.169.254",
  "172.16.0.1",
  "192.168.1.1",
  "100.64.0.1",
  "198.18.0.1",
  "::1",
  "fd00::1",
  "fe80::1",
  "::ffff:127.0.0.1",
  "::7f00:1",
  "::ffff:0:7f00:1",
  "64:ff9b::7f00:1",
  "64:ff9b::a9fe:a9fe",
  "fec0::1",
  "2002:7f00:1::",
];

const ALLOWED_HOSTS = [
  "example.com",
  "sub.example.co.uk",
  "8.8.8.8",
  "1.1.1.1",
  "2606:4700:4700::1111",
];

describe("isBlockedHostname", () => {
  it.each(BLOCKED_HOSTS)("blocks %s", (hostname) => {
    expect(isBlockedHostname(hostname)).toBe(true);
  });

  it.each(ALLOWED_HOSTS)("allows %s", (hostname) => {
    expect(isBlockedHostname(hostname)).toBe(false);
  });

  it("ignores case, trailing dots, and IPv6 brackets", () => {
    expect(isBlockedHostname("LOCALHOST.")).toBe(true);
    expect(isBlockedHostname("[::1]")).toBe(true);
    expect(isBlockedHostname("EXAMPLE.com.")).toBe(false);
  });

  it("rejects malformed dotted quads instead of reading them as IPv4", () => {
    expect(isPublicIpAddress("1.2.3.")).toBe(false);
    expect(isPublicIpAddress("1.2.3.999")).toBe(false);
  });
});

describe("renderer and main process agree on host policy", () => {
  it.each([...BLOCKED_HOSTS, ...ALLOWED_HOSTS])(
    "matches verdicts for %s",
    (hostname) => {
      const url = `https://${hostname.includes(":") && !hostname.startsWith("[") ? `[${hostname}]` : hostname}/v`;
      const mainAllows = (() => {
        try {
          parseProbeUrl(url);
          return true;
        } catch {
          return false;
        }
      })();

      expect(httpUrlSchema.safeParse(url).success).toBe(mainAllows);
    },
  );
});
