import { describe, expect, it } from "vitest";
import type { JobSpec, NetworkOptions } from "../services/manager.types";
import { buildDownloadArgs } from "../services/ytdlp-args";

const network: NetworkOptions = {
  rateLimit: "",
  retries: 10,
  concurrentFragments: 1,
  proxy: "",
};

function spec(url: string, action: "mark" | "remove"): JobSpec {
  return {
    url,
    format: null,
    outputTemplate: null,
    outputDir: "/tmp/downloads",
    presetId: null,
    extraArgs: [],
    title: null,
    playlistItems: null,
    sponsorblock: { action, categories: ["sponsor", "intro"] },
  };
}

describe("SponsorBlock download arguments", () => {
  it.each([
    ["https://www.youtube.com/watch?v=abc", "mark", "--sponsorblock-mark"],
    ["https://youtu.be/abc", "remove", "--sponsorblock-remove"],
    [
      "https://www.youtube-nocookie.com/embed/abc",
      "mark",
      "--sponsorblock-mark",
    ],
  ] as const)("applies to %s", (url, action, flag) => {
    const args = buildDownloadArgs(spec(url, action), network);

    expect(args).toContain(flag);
    expect(args).toContain("sponsor,intro");
  });

  it("uses clean category names for marked chapters", () => {
    const args = buildDownloadArgs(
      spec("https://www.youtube.com/watch?v=abc", "mark"),
      network,
    );

    expect(args).toContain("--sponsorblock-chapter-title");
    expect(args).toContain("%(category_names)l");
  });

  it.each([
    "https://example.com/video",
    "https://notyoutube.com/video",
    "https://youtube.com.example.com/video",
  ])("does not apply to %s", (url) => {
    const args = buildDownloadArgs(spec(url, "remove"), network);

    expect(args).not.toContain("--sponsorblock-mark");
    expect(args).not.toContain("--sponsorblock-remove");
  });
});

describe("request impersonation", () => {
  it("uses Chrome impersonation for downloads", () => {
    const args = buildDownloadArgs(
      spec("https://example.com/video", "mark"),
      network,
    );

    expect(args).toContain("--impersonate");
    expect(args).toContain("chrome");
  });

  it("sends the scanned page as Referer before the media URL", () => {
    const args = buildDownloadArgs(
      {
        ...spec("https://cdn.example/master.m3u8", "mark"),
        referer: "https://player.example/e/1",
      },
      network,
    );

    expect(args.slice(-3)).toEqual([
      "--add-headers",
      "Referer:https://player.example/e/1",
      "https://cdn.example/master.m3u8",
    ]);
  });

  it("adds no Referer header to ordinary jobs", () => {
    const args = buildDownloadArgs(
      spec("https://example.com/video", "mark"),
      network,
    );

    expect(args).not.toContain("--add-headers");
  });
});

describe("progress output", () => {
  it("limits how often yt-dlp prints progress", () => {
    const args = buildDownloadArgs(
      spec("https://example.com/video", "mark"),
      network,
    );

    expect(args[args.indexOf("--progress-delta") + 1]).toBe("0.1");
  });
});
