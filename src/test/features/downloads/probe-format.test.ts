import { describe, expect, it } from "vitest";
import {
  distinctFormats,
  isSegmented,
  preferFormat,
  recommendedFormatId,
} from "@/features/downloads/probe-format";
import type { ProbeFormat } from "@/lib/types";
import youtubeFormats from "../../fixtures/youtube-hls-and-dash-formats.json";

function format(patch: Partial<ProbeFormat>): ProbeFormat {
  return {
    formatId: "x",
    ext: "mp4",
    resolution: "640x360",
    fps: 30,
    vcodec: "avc1.4d401e",
    acodec: "none",
    filesize: null,
    filesizeApprox: null,
    tbr: null,
    abr: null,
    note: null,
    protocol: "https",
    ...patch,
  };
}

describe("preferFormat", () => {
  // YouTube's HLS 230 lists its peak bitrate (783k) while the equivalent
  // direct DASH file 134 lists its average (99k).
  const hls = format({ formatId: "230", protocol: "m3u8_native", tbr: 783 });
  const direct = format({ formatId: "134", protocol: "https", tbr: 99 });

  it("prefers a direct file over a segmented stream of the same quality", () => {
    expect(preferFormat(direct, hls)).toBe(true);
    expect(preferFormat(hls, direct)).toBe(false);
  });

  it("still compares bitrate between formats of the same kind", () => {
    const better = format({ formatId: "136", tbr: 200 });
    expect(preferFormat(better, direct)).toBe(true);
  });

  it("recognises segmented protocols", () => {
    expect(isSegmented(hls)).toBe(true);
    expect(isSegmented(format({ protocol: "http_dash_segments" }))).toBe(true);
    expect(isSegmented(direct)).toBe(false);
    expect(isSegmented(format({ protocol: null }))).toBe(false);
  });
});

// Real `yt-dlp -J` formats for a video whose HLS 360p stream (230) has frames
// without timestamps: choosing it made every download fail at the merge.
describe("format choice for a real YouTube probe", () => {
  const formats = youtubeFormats as ProbeFormat[];

  it("offers the direct 360p file instead of its HLS twin", () => {
    const ids = distinctFormats(formats).map((f) => f.formatId);

    expect(ids).toContain("134");
    expect(ids).not.toContain("230");
  });

  it("recommends the direct file", () => {
    expect(recommendedFormatId(distinctFormats(formats))).toBe("134");
  });

  it("never lists a segmented format when a direct twin exists", () => {
    const visible = distinctFormats(formats);
    expect(visible.filter(isSegmented).map((f) => f.formatId)).toEqual([]);
  });
});
