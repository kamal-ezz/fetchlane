import { describe, expect, it, vi } from "vitest";
import { validateSettings } from "../../core/validation/schemas";
import { registerIpcHandlers } from "../../ipc/register";

const settings = {
  outputDir: "/tmp/downloads",
  recentOutputDirs: ["/tmp/downloads"],
  maxConcurrent: 4,
  rateLimit: "",
  retries: 10,
  concurrentFragments: 1,
  proxy: "",
  desktopNotifications: true,
  historyRetentionDays: 30,
  sponsorblock: { action: "none", categories: [] },
};

describe("settings validation", () => {
  it("fills in settings added since the payload was saved", () => {
    expect(validateSettings(settings)).toEqual({
      ...settings,
      backgroundMode: true,
      preventSleep: true,
      downloadQuality: { quality: "1080", type: "mp4" },
      cookiesBrowser: "",
    });
    expect(() =>
      validateSettings({ ...settings, cookiesBrowser: "netscape" }),
    ).toThrow("cookiesBrowser");
  });

  it("rejects unknown, malformed, and oversized values", () => {
    expect(() => validateSettings({ ...settings, unknown: true })).toThrow(
      "settings.unknown is not supported",
    );
    expect(() =>
      validateSettings({ ...settings, desktopNotifications: "yes" }),
    ).toThrow("must be a boolean");
    expect(() =>
      validateSettings({ ...settings, backgroundMode: "yes" }),
    ).toThrow("must be a boolean");
    expect(() => validateSettings({ ...settings, preventSleep: 1 })).toThrow(
      "must be a boolean",
    );
    expect(() =>
      validateSettings({
        ...settings,
        recentOutputDirs: new Array(7).fill("/tmp"),
      }),
    ).toThrow("more than 6 paths");
  });
});

it("applies network settings before a new concurrency limit starts queued jobs", async () => {
  const calls: string[] = [];
  const manager = {
    setNetworkOptions: vi.fn(() => calls.push("network")),
    setMaxConcurrent: vi.fn(() => calls.push("concurrency")),
    pruneTerminalHistory: vi.fn(),
  };
  const db = { kvSet: vi.fn(() => calls.push("persist")) };
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  registerIpcHandlers(
    {
      handle: (channel, listener) =>
        handlers.set(channel, (...args) => listener({} as never, ...args)),
    },
    {
      manager,
      db,
      setDesktopNotifications: vi.fn(),
      applyBackgroundSettings: vi.fn(),
    } as never,
  );

  await handlers.get("preferences-save")!(settings);

  expect(calls).toEqual(["persist", "network", "concurrency"]);
  expect(manager.setMaxConcurrent).toHaveBeenCalledWith(settings.maxConcurrent);
  expect(manager.pruneTerminalHistory).toHaveBeenCalledOnce();
});
