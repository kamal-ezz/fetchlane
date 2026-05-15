import { describe, expect, it } from "vitest";
import {
  automaticRetryAttempts,
  parseOutputPath,
  parseProgressLine,
  retryDelayMs,
  retryableFailureReason,
} from "./manager";

describe("parseProgressLine", () => {
  it("parses yt-dlp progress template output", () => {
    expect(parseProgressLine("PROGRESS|50|200|220|10|15")).toEqual({
      downloadedBytes: 50,
      totalBytes: 200,
      totalBytesEstimate: 220,
      speedBps: 10,
      etaSeconds: 15,
      percent: 25,
    });
  });

  it("uses estimated totals when exact totals are unavailable", () => {
    expect(parseProgressLine("PROGRESS|50|NA|200|None|")).toEqual({
      downloadedBytes: 50,
      totalBytes: null,
      totalBytesEstimate: 200,
      speedBps: null,
      etaSeconds: null,
      percent: 25,
    });
  });

  it("handles missing totals as indeterminate progress", () => {
    expect(parseProgressLine("PROGRESS|50|NA|NA|None|")).toEqual({
      downloadedBytes: 50,
      totalBytes: null,
      totalBytesEstimate: null,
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

describe("retry helpers", () => {
  it("caps automatic whole-job retries", () => {
    expect(automaticRetryAttempts(0)).toBe(0);
    expect(automaticRetryAttempts(2)).toBe(2);
    expect(automaticRetryAttempts(10)).toBe(3);
  });

  it("backs off between attempts", () => {
    expect(retryDelayMs(1)).toBe(1500);
    expect(retryDelayMs(2)).toBe(3000);
    expect(retryDelayMs(3)).toBe(6000);
  });

  it("retries transient network failures", () => {
    expect(
      retryableFailureReason(1, "ERROR: HTTP Error 503: Service Unavailable", []),
    ).toBe("temporary network issue");
  });

  it("does not retry permanent extraction failures", () => {
    expect(
      retryableFailureReason(
        1,
        "ERROR: Video unavailable. This video is private",
        [],
      ),
    ).toBeNull();
  });
});
