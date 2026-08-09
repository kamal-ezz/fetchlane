import { describe, expect, it, vi } from "vitest";
import {
  assertSafeProbeUrl,
  HostResolutionError,
  isPublicIpAddress,
  parseProbeUrl,
} from "../core/url-security";

describe("probe URL security", () => {
  it.each([
    "http://127.0.0.1/admin",
    "http://2130706433/admin",
    "http://10.0.0.1/video",
    "http://169.254.169.254/latest/meta-data",
    "http://192.168.1.20/video",
    "http://[::1]/video",
    "http://[::ffff:127.0.0.1]/video",
    "http://device.local/video",
    "http://intranet/video",
  ])("rejects local or special address %s", (url) => {
    expect(() => parseProbeUrl(url)).toThrow(/local|private/i);
  });

  it("rejects credential-bearing URLs", () => {
    expect(() =>
      parseProbeUrl("https://user:secret@example.com/video"),
    ).toThrow(/usernames or passwords/i);
  });

  it("accepts public IP address families", () => {
    expect(isPublicIpAddress("93.184.216.34")).toBe(true);
    expect(isPublicIpAddress("2606:4700:4700::1111")).toBe(true);
  });

  it("rejects a hostname when any resolved address is private", async () => {
    const resolveHost = vi.fn(async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]);
    await expect(
      assertSafeProbeUrl("https://example.com/video", resolveHost),
    ).rejects.toThrow(/resolves to a local or private/i);
  });

  it("marks an unresolvable hostname as a retryable resolution failure", async () => {
    const resolveHost = vi.fn(() => Promise.reject(new Error("ESERVFAIL")));
    await expect(
      assertSafeProbeUrl("https://example.com/video", resolveHost),
    ).rejects.toBeInstanceOf(HostResolutionError);
  });

  it("keeps a blocked private address out of the retryable class", async () => {
    const resolveHost = vi.fn(async () => [
      { address: "127.0.0.1", family: 4 },
    ]);
    await expect(
      assertSafeProbeUrl("https://example.com/video", resolveHost),
    ).rejects.not.toBeInstanceOf(HostResolutionError);
  });

  it("returns a normalized URL when every resolved address is public", async () => {
    const resolveHost = vi.fn(async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "2606:4700:4700::1111", family: 6 },
    ]);
    await expect(
      assertSafeProbeUrl("https://example.com/video", resolveHost),
    ).resolves.toBe("https://example.com/video");
  });
});
