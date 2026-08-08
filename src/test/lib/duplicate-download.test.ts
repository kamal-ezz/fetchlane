import { describe, expect, it } from "vitest";
import {
  copyOutputTemplate,
  duplicateCount,
  isDuplicateDownload,
} from "@/lib/duplicate-download";
import type { Job, JobSpec } from "@/lib/types";

const spec: JobSpec = {
  url: "https://video.example/watch?id=42#comments",
  format: "bv*[height<=720]+ba/b[height<=720]",
  outputTemplate: "%(title)s.%(ext)s",
  outputDir: "/Users/kamal/Downloads/",
  presetId: "best-720p",
  extraArgs: ["--embed-metadata"],
  title: "Example video",
  playlistItems: null,
};

function job(state: Job["state"]): Job {
  return {
    id: crypto.randomUUID(),
    spec: { ...spec, extraArgs: [...spec.extraArgs] },
    state,
    progress: {
      downloadedBytes: null,
      totalBytes: null,
      totalBytesEstimate: null,
      speedBps: null,
      etaSeconds: null,
      percent: null,
    },
    error: null,
    logTail: [],
    outputFile: null,
    queuePosition: null,
    createdAt: 0,
    finishedAt: null,
  };
}

describe("duplicate downloads", () => {
  it("requires the same normalized source, format, destination, and recipe", () => {
    expect(
      isDuplicateDownload(spec, {
        ...spec,
        url: "https://video.example/watch?id=42",
      }),
    ).toBe(true);
    expect(
      isDuplicateDownload(spec, { ...spec, outputDir: "/Users/kamal/Other" }),
    ).toBe(false);
    expect(isDuplicateDownload(spec, { ...spec, format: "best" })).toBe(false);
    expect(isDuplicateDownload(spec, { ...spec, extraArgs: [] })).toBe(false);
    expect(
      isDuplicateDownload(
        { ...spec, downloadEngine: "direct" },
        { ...spec, downloadEngine: "hls" },
      ),
    ).toBe(false);
  });

  it("counts active and completed matches, but not failed or cancelled jobs", () => {
    expect(
      duplicateCount(
        [job("queued"), job("completed"), job("failed"), job("cancelled")],
        spec,
      ),
    ).toBe(2);
  });

  it("adds an incrementing copy suffix before yt-dlp's extension placeholder", () => {
    expect(copyOutputTemplate("%(title)s.%(ext)s", 2)).toBe(
      "%(title)s (copy 2).%(ext)s",
    );
    expect(copyOutputTemplate(null, 3)).toBe("%(title)s (copy 3).%(ext)s");
  });
});
