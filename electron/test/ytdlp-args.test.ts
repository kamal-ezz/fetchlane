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

  it("passes managed FFmpeg and JavaScript runtimes to yt-dlp", () => {
    const args = buildDownloadArgs(
      spec("https://example.com/video", "mark"),
      network,
      [
        "--ffmpeg-location",
        "/runtime/ffmpeg",
        "--js-runtimes",
        "deno:/runtime/deno",
      ],
    );

    expect(args).toContain("/runtime/ffmpeg");
    expect(args).toContain("deno:/runtime/deno");
  });
});
