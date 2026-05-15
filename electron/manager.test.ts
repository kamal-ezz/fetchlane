import { describe, expect, it } from "vitest";
import { parseOutputPath, parseProgressLine } from "./manager";

describe("parseProgressLine", () => {
  it("parses yt-dlp progress template output", () => {
    expect(parseProgressLine("PROGRESS|50|200|10|15")).toEqual({
      downloadedBytes: 50,
      totalBytes: 200,
      speedBps: 10,
      etaSeconds: 15,
      percent: 25,
    });
  });

  it("handles missing totals as indeterminate progress", () => {
    expect(parseProgressLine("PROGRESS|50|NA|None|")).toEqual({
      downloadedBytes: 50,
      totalBytes: null,
      speedBps: null,
      etaSeconds: null,
      percent: null,
    });
  });

  it("ignores normal log lines", () => {
    expect(parseProgressLine("[download] Destination: file.mp4")).toBeNull();
  });
});

describe("parseOutputPath", () => {
  it("captures download destinations", () => {
    expect(parseOutputPath("[download] Destination: /tmp/video.mp4")).toBe(
      "/tmp/video.mp4",
    );
  });

  it("captures merger output paths", () => {
    expect(
      parseOutputPath('[Merger] Merging formats into "/tmp/final file.mp4"'),
    ).toBe("/tmp/final file.mp4");
  });

  it("captures extracted audio destinations", () => {
    expect(parseOutputPath("[ExtractAudio] Destination: /tmp/audio.mp3")).toBe(
      "/tmp/audio.mp3",
    );
  });
});
