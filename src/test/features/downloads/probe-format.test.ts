import { describe, expect, it } from "vitest";
import { isSegmented, preferFormat } from "@/features/downloads/probe-format";
import type { ProbeFormat } from "@/lib/types";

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
