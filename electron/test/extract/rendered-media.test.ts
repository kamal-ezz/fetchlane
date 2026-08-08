import { describe, expect, it, vi } from "vitest";
import {
  enrichDirectSourceSizes,
  enrichRenderedSources,
  parseRenderedMedia,
  renderedDuration,
} from "../../extract/rendered-media";

describe("rendered media metadata", () => {
  it("adds dimensions and codecs to a matching direct source", () => {
    const media = parseRenderedMedia([
      {
        urls: ["https://cdn.example.com/video.mp4#playback"],
        kind: "video",
        width: 1920,
        height: 1080,
        duration: 125.5,
        mediaType: 'video/mp4; codecs="avc1.640028, mp4a.40.2"',
      },
    ]);

    expect(
      enrichRenderedSources(
        [{ url: "https://cdn.example.com/video.mp4", kind: "direct" }],
        media,
      ),
    ).toEqual([
      {
        url: "https://cdn.example.com/video.mp4",
        kind: "direct",
        resolution: "1920x1080",
        vcodec: "avc1.640028",
        acodec: "mp4a.40.2",
      },
    ]);
    expect(renderedDuration(media)).toBe(125.5);
  });

  it("ignores malformed and non-network media entries", () => {
    expect(
      parseRenderedMedia([
        null,
        { urls: ["blob:local"], kind: "video", width: -1 },
      ]),
    ).toEqual([]);
  });

  it("fills missing direct sizes without probing known or HLS sources", async () => {
    const resolveSize = vi.fn(async () => 8192);
    const result = await enrichDirectSourceSizes(
      [
        { url: "https://cdn.example.com/one.mp4", kind: "direct" },
        {
          url: "https://cdn.example.com/known.mp4",
          kind: "direct",
          filesize: 4096,
        },
        { url: "https://cdn.example.com/master.m3u8", kind: "hls" },
      ],
      resolveSize,
    );

    expect(resolveSize).toHaveBeenCalledOnce();
    expect(result[0]?.filesize).toBe(8192);
    expect(result[1]?.filesize).toBe(4096);
    expect(result[2]?.filesize).toBeUndefined();
  });
});
