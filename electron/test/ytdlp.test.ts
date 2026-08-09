import { describe, expect, it } from "vitest";
import {
  YtdlpBin,
  parseMediaProbe,
  parseProbe,
  serializeCookies,
} from "../services/ytdlp";

describe("YtdlpBin proxy", () => {
  it("uses the guarded proxy unless the user configured one", () => {
    const ytdlp = new YtdlpBin(undefined, undefined, (upstream) =>
      upstream ? "http://route@127.0.0.1:54321/" : "http://127.0.0.1:54321/",
    );

    expect(ytdlp.proxyUrl("")).toBe("http://127.0.0.1:54321/");
    expect(ytdlp.proxyUrl(" http://proxy.example:8080 ")).toBe(
      "http://route@127.0.0.1:54321/",
    );
  });
});

describe("parseProbe", () => {
  it("reads the formats array when the extractor provides one", () => {
    const result = parseProbe(
      {
        title: "Clip",
        formats: [
          {
            format_id: "137",
            ext: "mp4",
            resolution: "1920x1080",
            vcodec: "avc1.640028",
            acodec: "none",
          },
        ],
      },
      "https://example.com/watch",
    );
    expect(result.kind).toBe("video");
    expect(result.formats.map((f) => f.formatId)).toEqual(["137"]);
  });

  it("synthesizes a format for single-stream extractors that omit formats", () => {
    const result = parseProbe(
      {
        _type: "video",
        title: "Single stream",
        url: "https://cdn.example.com/media.mp4",
        ext: "mp4",
        width: 1280,
        height: 720,
        filesize: 4096,
      },
      "https://example.com/video/1",
    );
    expect(result.formats).toHaveLength(1);
    expect(result.formats[0]).toMatchObject({
      formatId: "0",
      ext: "mp4",
      resolution: "1280x720",
      filesize: 4096,
    });
  });

  it("keeps the extractor's own format id when it reports one", () => {
    const result = parseProbe(
      {
        format_id: "hls-1080",
        url: "https://cdn.example.com/master.m3u8",
        ext: "mp4",
      },
      "https://example.com/live",
    );
    expect(result.formats[0].formatId).toBe("hls-1080");
  });

  it("does not synthesize a format for playlists", () => {
    const result = parseProbe(
      {
        _type: "playlist",
        url: "https://example.com/playlist",
        entries: [{ url: "https://example.com/v/1", title: "One" }],
      },
      "https://example.com/playlist",
    );
    expect(result.kind).toBe("playlist");
    expect(result.formats).toHaveLength(0);
    expect(result.entries).toHaveLength(1);
  });
});

describe("parseMediaProbe", () => {
  it("carries a combined HLS format into the native download handoff", () => {
    const result = parseMediaProbe(
      {
        http_headers: { Referer: "https://example.com/watch" },
        formats: [
          {
            format_id: "hls-720",
            url: "https://cdn.example.com/media.m3u8?token=one",
            protocol: "m3u8_native",
            vcodec: "h264",
            acodec: "aac",
            http_headers: { "User-Agent": "Browser" },
          },
        ],
      },
      "https://example.com/watch",
    );

    expect(result.resolvedFormats).toEqual([
      {
        formatId: "hls-720",
        url: "https://cdn.example.com/media.m3u8?token=one",
        kind: "hls",
        httpHeaders: {
          Referer: "https://example.com/watch",
          "User-Agent": "Browser",
        },
      },
    ]);
  });

  it("keeps video-only formats on yt-dlp for audio merging", () => {
    const result = parseMediaProbe(
      {
        formats: [
          {
            format_id: "video-only",
            url: "https://cdn.example.com/video.mp4",
            protocol: "https",
            vcodec: "h264",
            acodec: "none",
          },
        ],
      },
      "https://example.com/watch",
    );

    expect(result.resolvedFormats).toEqual([]);
  });
});

describe("serializeCookies", () => {
  it("exports safe target cookies in Netscape format", () => {
    expect(
      serializeCookies(
        [
          {
            name: "session",
            value: "secret",
            domain: ".example.com",
            hostOnly: false,
            path: "/video",
            secure: true,
            expirationDate: 2_000.9,
          },
          { name: "host", value: "only" },
          { name: "unsafe\nname", value: "ignored" },
        ],
        "video.example.com",
      ),
    ).toBe(
      "# Netscape HTTP Cookie File\n" +
        ".example.com\tTRUE\t/video\tTRUE\t2000\tsession\tsecret\n" +
        "video.example.com\tFALSE\t/\tFALSE\t0\thost\tonly\n",
    );
  });
});
