import { describe, expect, it } from "vitest";
import {
  hlsPlaylistFingerprint,
  parseHlsPlaylist,
} from "../services/hls-playlist";

const playlistUrl = "https://media.example.com/path/master.m3u8";

function mediaPlaylistFingerprint(text: string): string {
  const parsed = parseHlsPlaylist(text, playlistUrl);
  if (parsed.kind !== "media") throw new Error("expected a media playlist");
  return hlsPlaylistFingerprint(parsed);
}

describe("HLS playlist parsing", () => {
  it("selects the highest-bandwidth inline-audio variant", () => {
    const playlist = parseHlsPlaylist(
      `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=800000,AVERAGE-BANDWIDTH=600000
low/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2400000,AVERAGE-BANDWIDTH=1800000
../high/index.m3u8`,
      playlistUrl,
    );

    expect(playlist).toEqual({
      kind: "master",
      selectedUrl: "https://media.example.com/high/index.m3u8",
    });
  });

  it("parses maps, AES-128 state, media sequences, and implicit byte ranges", () => {
    const playlist = parseHlsPlaylist(
      `#EXTM3U
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-MEDIA-SEQUENCE:40
#EXT-X-KEY:METHOD=AES-128,URI="keys/key.bin",IV=0x2a
#EXT-X-MAP:URI="init.mp4",BYTERANGE="100@0"
#EXTINF:4.0,
#EXT-X-BYTERANGE:200@100
media.mp4
#EXTINF:5.5,
#EXT-X-BYTERANGE:300
media.mp4
#EXT-X-ENDLIST`,
      playlistUrl,
    );

    expect(playlist).toMatchObject({
      kind: "media",
      url: playlistUrl,
      segments: [
        {
          index: 0,
          sequence: 40,
          duration: 4,
          url: "https://media.example.com/path/media.mp4",
          byteRange: { start: 100, end: 299 },
          key: {
            url: "https://media.example.com/path/keys/key.bin",
            ivHex: "0000000000000000000000000000002a",
          },
          map: {
            url: "https://media.example.com/path/init.mp4",
            byteRange: { start: 0, end: 99 },
          },
        },
        {
          index: 1,
          sequence: 41,
          duration: 5.5,
          byteRange: { start: 300, end: 599 },
        },
      ],
    });
  });

  it.each([
    [
      "low-latency parts",
      `#EXTM3U
#EXT-X-PART:DURATION=0.5,URI="part.m4s"
#EXTINF:4,
segment.m4s
#EXT-X-ENDLIST`,
    ],
    [
      "SAMPLE-AES encryption",
      `#EXTM3U
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="key.bin"
#EXTINF:4,
segment.ts
#EXT-X-ENDLIST`,
    ],
    [
      "encrypted maps without an explicit IV",
      `#EXTM3U
#EXT-X-KEY:METHOD=AES-128,URI="key.bin"
#EXT-X-MAP:URI="init.mp4"
#EXTINF:4,
segment.m4s
#EXT-X-ENDLIST`,
    ],
  ])("rejects %s for yt-dlp fallback", (_name, playlist) => {
    expect(() => parseHlsPlaylist(playlist, playlistUrl)).toThrow();
  });

  it("identifies active playlists for native FFmpeg capture", () => {
    expect(
      parseHlsPlaylist(
        `#EXTM3U
#EXT-X-PLAYLIST-TYPE:EVENT
#EXTINF:4,
segment.ts`,
        playlistUrl,
      ),
    ).toMatchObject({ kind: "media", live: true });
  });

  it("survives a restamped session token so a resumed download keeps its segments", () => {
    const withToken = (token: string) =>
      mediaPlaylistFingerprint(`#EXTM3U
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-TOKEN=${token}
#EXTINF:4.0,
segment0.ts
#EXTINF:4.0,
segment1.ts
#EXT-X-ENDLIST`);

    expect(withToken("aaaaaaaa")).toBe(withToken("bbbbbbbb"));
  });

  it("changes when the segments themselves change", () => {
    const base = `#EXTM3U
#EXT-X-PLAYLIST-TYPE:VOD
#EXTINF:4.0,
segment0.ts
#EXTINF:4.0,
`;

    expect(
      mediaPlaylistFingerprint(`${base}segment1.ts\n#EXT-X-ENDLIST`),
    ).not.toBe(mediaPlaylistFingerprint(`${base}other1.ts\n#EXT-X-ENDLIST`));
  });

  it("rejects variants whose audio is stored in a separate rendition", () => {
    expect(() =>
      parseHlsPlaylist(
        `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",URI="audio.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=2000000,AUDIO="audio"
video.m3u8`,
        playlistUrl,
      ),
    ).toThrow("separate audio playlists");
  });
});
