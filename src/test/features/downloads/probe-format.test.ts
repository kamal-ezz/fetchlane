import { describe, expect, it } from "vitest";
import {
  distinctFormats,
  estimateDownload,
  formatSelector,
  isSegmented,
  preferFormat,
  recommendedFormatId,
  sortFormats,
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

describe("formatSelector", () => {
  it("pairs MP4 video with AAC so the merge stays MP4", () => {
    expect(formatSelector(format({ formatId: "134", ext: "mp4" }))).toBe(
      "134+bestaudio[ext=m4a]/134+bestaudio/134",
    );
  });

  it("pairs WebM video with WebM audio", () => {
    expect(
      formatSelector(format({ formatId: "243", ext: "webm", vcodec: "vp9" })),
    ).toBe("243+bestaudio[ext=webm]/243+bestaudio/243");
  });

  it("takes any audio for other containers", () => {
    expect(formatSelector(format({ formatId: "v1", ext: "flv" }))).toBe(
      "v1+bestaudio/v1",
    );
  });

  it("leaves formats that already have audio, or no video, alone", () => {
    expect(
      formatSelector(format({ formatId: "18", acodec: "mp4a.40.2" })),
    ).toBe("18");
    expect(
      formatSelector(
        format({ formatId: "140", vcodec: "none", acodec: "mp4a.40.2" }),
      ),
    ).toBe("140");
  });
});

describe("estimateDownload", () => {
  const formats = [
    format({ formatId: "1080", resolution: "1920x1080", filesize: 600 }),
    format({ formatId: "720", resolution: "1280x720", filesize: 300 }),
    format({
      formatId: "720w",
      ext: "webm",
      vcodec: "vp9",
      resolution: "1280x720",
      filesize: 250,
    }),
    format({
      formatId: "audio",
      ext: "m4a",
      resolution: null,
      vcodec: "none",
      acodec: "mp4a.40.2",
      filesize: 40,
    }),
  ];

  it("adds the audio stream yt-dlp merges into a video-only one", () => {
    expect(estimateDownload(formats, { quality: "720", type: "mp4" })).toEqual({
      label: "720p",
      bytes: 340,
    });
    expect(
      estimateDownload(formats, { quality: "1080", type: "webm" }),
    ).toEqual({ label: "720p", bytes: 290 });
  });

  it("reports audio-only downloads and the closest lower quality", () => {
    expect(
      estimateDownload(formats, { quality: "audio", type: "mp3" }),
    ).toEqual({ label: "Audio only", bytes: 40 });
    expect(
      estimateDownload(formats, { quality: "best", type: "mp4" })?.label,
    ).toBe("1080p");
    expect(
      estimateDownload(formats, { quality: "360", type: "mp4" }),
    ).toBeNull();
  });
});

describe("sortFormats", () => {
  const formats = [
    format({
      formatId: "audio",
      vcodec: "none",
      acodec: "opus",
      resolution: null,
      filesize: 9,
    }),
    format({ formatId: "v360", resolution: "640x360", filesize: 3 }),
    format({
      formatId: "av360",
      resolution: "640x360",
      acodec: "mp4a",
      filesize: 2,
    }),
    format({ formatId: "v720", resolution: "1280x720", filesize: 5 }),
    format({ formatId: "v720-big", resolution: "1280x720", filesize: 8 }),
  ];
  const ids = (list: ProbeFormat[]) => list.map((f) => f.formatId);

  it("puts the recommended format first, then groups by kind, larger first", () => {
    expect(
      ids(sortFormats(formats, { sort: "default", recommendedId: "v360" })),
    ).toEqual(["v360", "av360", "v720-big", "v720", "audio"]);
    expect(ids(sortFormats(formats, { sort: "default" }))[0]).toBe("av360");
  });

  it("sorts by resolution or size in either direction without changing the input", () => {
    const input = [...formats];
    expect(ids(sortFormats(formats, { sort: "size" }))).toEqual([
      "audio",
      "v720-big",
      "v720",
      "v360",
      "av360",
    ]);
    expect(
      ids(sortFormats(formats, { sort: "size", ascending: true })),
    ).toEqual(["av360", "v360", "v720", "v720-big", "audio"]);
    expect(
      ids(sortFormats(formats, { sort: "resolution" })).slice(0, 2),
    ).toEqual(["v720", "v720-big"]);
    expect(
      ids(sortFormats(formats, { sort: "resolution", ascending: true }))[0],
    ).toBe("audio");
    expect(formats).toEqual(input);
  });
});
