import { describe, expect, it } from "vitest";
import { validatePresets } from "../../core/validation/presets";
import { validateSettings } from "../../core/validation/settings";

const settings = {
  outputDir: "/tmp/downloads",
  recentOutputDirs: ["/tmp/downloads"],
  maxConcurrent: 4,
  cookiesFromBrowser: null,
  rateLimit: "",
  retries: 10,
  concurrentFragments: 1,
  proxy: "",
  desktopNotifications: true,
  historyRetentionDays: 30,
};

const preset = {
  id: "best",
  name: "Best",
  format: "bv*+ba/b",
  outputDir: null,
  outputTemplate: "%(title)s.%(ext)s",
  extraArgs: ["--merge-output-format", "mp4"],
  subtitles: { mode: "none", langs: "en" },
  sponsorblock: { action: "none", categories: [] },
  postprocessing: {
    embedMetadata: false,
    embedThumbnail: false,
    embedChapters: false,
    writeThumbnail: false,
    writeInfoJson: false,
    splitChapters: false,
    recodeVideo: null,
  },
};

describe("settings validation", () => {
  it("accepts a complete settings payload", () => {
    expect(validateSettings(settings)).toEqual(settings);
  });

  it("rejects unknown, malformed, and oversized values", () => {
    expect(() => validateSettings({ ...settings, unknown: true })).toThrow(
      "settings.unknown is not supported",
    );
    expect(() =>
      validateSettings({ ...settings, desktopNotifications: "yes" }),
    ).toThrow("must be a boolean");
    expect(() =>
      validateSettings({
        ...settings,
        recentOutputDirs: new Array(7).fill("/tmp"),
      }),
    ).toThrow("more than 6 paths");
  });
});

describe("preset validation", () => {
  it("accepts a complete preset payload", () => {
    expect(validatePresets([preset])).toEqual([preset]);
  });

  it("rejects unsafe arguments and duplicate ids", () => {
    expect(() =>
      validatePresets([{ ...preset, extraArgs: ["-o/tmp/file"] }]),
    ).toThrow("disallowed yt-dlp option");
    expect(() => validatePresets([preset, preset])).toThrow("duplicate id");
  });
});
