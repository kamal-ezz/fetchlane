import { describe, expect, it } from "vitest";
import { parseProbe, releaseAssetName } from "./ytdlp";

describe("releaseAssetName", () => {
  it("prefers the standalone Linux builds that bundle curl_cffi", () => {
    expect(releaseAssetName("linux", "x64", false)).toBe("yt-dlp_linux");
    expect(releaseAssetName("linux", "arm64", false)).toBe(
      "yt-dlp_linux_aarch64",
    );
  });

  it("uses the musl builds on musl systems", () => {
    expect(releaseAssetName("linux", "x64", true)).toBe("yt-dlp_musllinux");
    expect(releaseAssetName("linux", "arm64", true)).toBe(
      "yt-dlp_musllinux_aarch64",
    );
  });

  it("falls back to the dependency-free zip where no standalone build exists", () => {
    expect(releaseAssetName("linux", "arm", false)).toBe("yt-dlp");
    expect(releaseAssetName("freebsd", "x64", false)).toBe("yt-dlp");
  });

  it("picks the matching Windows and macOS assets", () => {
    expect(releaseAssetName("win32", "x64", false)).toBe("yt-dlp.exe");
    expect(releaseAssetName("win32", "arm64", false)).toBe("yt-dlp_arm64.exe");
    expect(releaseAssetName("win32", "ia32", false)).toBe("yt-dlp_x86.exe");
    expect(releaseAssetName("darwin", "arm64", false)).toBe("yt-dlp_macos");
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
