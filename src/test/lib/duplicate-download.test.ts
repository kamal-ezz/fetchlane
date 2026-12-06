import { describe, expect, it } from "vitest";
import {
  copyOutputTemplate,
  duplicateDownloadKey,
} from "@/lib/duplicate-download";
import type { JobSpec } from "@/lib/types";

const spec: JobSpec = {
  url: "https://video.example/watch?id=42#comments",
  format: "bv*[height<=720]+ba/b[height<=720]",
  outputTemplate: "%(title)s.%(ext)s",
  outputDir: "/Users/kamal/Downloads/",
  extraArgs: ["--embed-metadata"],
  title: "Example video",
  playlistItems: null,
};

describe("duplicate downloads", () => {
  it("requires the same normalized source, format, destination, and recipe", () => {
    const baseKey = duplicateDownloadKey(spec);
    expect(
      duplicateDownloadKey({
        ...spec,
        url: "https://video.example/watch?id=42",
      }),
    ).toBe(baseKey);
    expect(
      duplicateDownloadKey({ ...spec, outputDir: "/Users/kamal/Other" }),
    ).not.toBe(baseKey);
    expect(duplicateDownloadKey({ ...spec, format: "best" })).not.toBe(baseKey);
    expect(duplicateDownloadKey({ ...spec, extraArgs: [] })).not.toBe(baseKey);
  });

  it("adds an incrementing copy suffix before yt-dlp's extension placeholder", () => {
    expect(copyOutputTemplate("%(title)s.%(ext)s", 2)).toBe(
      "%(title)s (copy 2).%(ext)s",
    );
    expect(copyOutputTemplate(null, 3)).toBe("%(title)s (copy 3).%(ext)s");
  });
});
