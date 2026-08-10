import { describe, expect, it, vi } from "vitest";
import { DailymotionProbeBackend } from "../../../extract/backends/dailymotion";
import { FacebookProbeBackend } from "../../../extract/backends/facebook";
import { InstagramProbeBackend } from "../../../extract/backends/instagram";
import { KickProbeBackend } from "../../../extract/backends/kick";
import { LinkedinProbeBackend } from "../../../extract/backends/linkedin";
import { RedditProbeBackend } from "../../../extract/backends/reddit";
import { SoundcloudProbeBackend } from "../../../extract/backends/soundcloud";
import { TumblrProbeBackend } from "../../../extract/backends/tumblr";
import { TwitchProbeBackend } from "../../../extract/backends/twitch";
import { XProbeBackend } from "../../../extract/backends/x";
import { ExtractionFailure } from "../../../extract/types";

const context = {
  depth: 0,
  probeNested: async () => {
    throw new Error("not used");
  },
};

describe("native site probe backends", () => {
  it("extracts Reddit-hosted HLS with audio-capable manifest options", async () => {
    const backend = new RedditProbeBackend(
      vi.fn(async () =>
        Response.json([
          {
            data: {
              children: [
                {
                  data: {
                    title: "Native Reddit video",
                    author: "alice",
                    url: "https://v.redd.it/abc",
                    secure_media: {
                      reddit_video: {
                        hls_url: "https://v.redd.it/abc/HLSPlaylist.m3u8",
                        duration: 12,
                      },
                    },
                  },
                },
              ],
            },
          },
        ]),
      ),
    );
    const result = await backend.probe(
      "https://www.reddit.com/r/videos/comments/abc/native_video/",
      context,
    );
    expect(result.sources[0]).toMatchObject({ kind: "hls" });
    expect(new URL(result.sources[0].url).searchParams.get("f")).toBe(
      "hd,subsAll",
    );
  });

  it("extracts Dailymotion HLS and direct qualities", async () => {
    const backend = new DailymotionProbeBackend(
      vi.fn(async () =>
        Response.json({
          title: "Daily video",
          duration: 25,
          owner: { screenname: "Daily uploader" },
          qualities: {
            auto: [
              {
                type: "application/x-mpegURL",
                url: "https://proxy.dmcdn.net/video/master.m3u8",
              },
            ],
            720: [
              {
                type: "video/mp4",
                url: "https://proxy.dmcdn.net/video/H264-1280x720.mp4",
              },
            ],
          },
        }),
      ),
    );
    const result = await backend.probe(
      "https://www.dailymotion.com/video/x123abc",
      context,
    );
    expect(result.sources.map(({ kind }) => kind)).toEqual(["hls", "direct"]);
  });

  it("expands Dailymotion playlists through the public GraphQL API", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ access_token: "public-token" }))
      .mockResolvedValueOnce(
        Response.json({
          data: {
            collection: {
              videos: {
                edges: [
                  {
                    node: {
                      xid: "x1",
                      url: "https://www.dailymotion.com/video/x1",
                    },
                  },
                ],
              },
            },
          },
        }),
      );
    const result = await new DailymotionProbeBackend(fetcher).probe(
      "https://www.dailymotion.com/playlist/xabc",
      context,
    );
    expect(result).toMatchObject({
      probe: {
        kind: "playlist",
        entries: [{ url: "https://www.dailymotion.com/video/x1" }],
      },
    });
    expect(fetcher.mock.calls[1][1]?.headers).toMatchObject({
      Authorization: "Bearer public-token",
    });
  });

  it("extracts native Tumblr and LinkedIn page media", async () => {
    const tumblr = new TumblrProbeBackend(
      vi.fn(
        async () =>
          new Response(
            '<meta property="og:title" content="Tumblr post"><meta property="og:video" content="https://va.media.tumblr.com/video.mp4">',
          ),
      ),
    );
    const linkedin = new LinkedinProbeBackend(
      vi.fn(
        async () =>
          new Response(
            '<meta property="og:title" content="LinkedIn post"><video data-sources="[{&quot;src&quot;:&quot;https://media.licdn.com/video.mp4&quot;,&quot;type&quot;:&quot;video/mp4&quot;}]"></video>',
          ),
      ),
    );
    expect(
      (
        await tumblr.probe(
          "https://alice.tumblr.com/post/123456789/video",
          context,
        )
      ).sources[0].url,
    ).toBe("https://va.media.tumblr.com/video.mp4");
    expect(
      (
        await linkedin.probe(
          "https://www.linkedin.com/posts/alice-video-1234567890-abCD",
          context,
        )
      ).sources[0].url,
    ).toBe("https://media.licdn.com/video.mp4");
  });

  it("extracts Kick live, VOD, and clip API shapes", async () => {
    const responses = [
      {
        playback_url: "https://kick.com/live.m3u8",
        livestream: {
          session_title: "Live",
          thumbnail: { url: "https://kick.com/live.jpg" },
        },
      },
      {
        source: "https://kick.com/vod.m3u8",
        livestream: { session_title: "VOD", duration: 12000 },
      },
      {
        clip: {
          title: "Clip",
          clip_url: "https://kick.com/clip.mp4",
          duration: 8,
        },
      },
    ];
    const backend = new KickProbeBackend(
      vi.fn(async () => Response.json(responses.shift())),
    );
    expect(
      (await backend.probe("https://kick.com/alice", context)).sources[0].kind,
    ).toBe("hls");
    expect(
      (
        await backend.probe(
          "https://kick.com/alice/videos/12345678-1234-1234-1234-123456789abc",
          context,
        )
      ).probe?.duration,
    ).toBe(12);
    expect(
      (await backend.probe("https://kick.com/alice/clips/clip_abc", context))
        .sources[0].kind,
    ).toBe("direct");
  });

  it("discovers SoundCloud's client ID and resolves a track transcoding", async () => {
    const clientId = "12345678901234567890123456789012";
    const fetcher = vi.fn(async (url: string) => {
      if (url === "https://soundcloud.com/")
        return new Response(
          '<script src="https://a-v2.sndcdn.com/app.js"></script>',
        );
      if (url.endsWith("app.js"))
        return new Response(`client_id:"${clientId}"`);
      if (url.includes("/resolve?"))
        return Response.json({
          title: "Track",
          duration: 30000,
          media: {
            transcodings: [
              {
                url: "https://api-v2.soundcloud.com/media/1",
                preset: "mp3_0_1",
                format: { protocol: "progressive", mime_type: "audio/mpeg" },
              },
            ],
          },
        });
      return Response.json({ url: "https://cf-media.sndcdn.com/track.mp3" });
    });
    const result = await new SoundcloudProbeBackend(fetcher).probe(
      "https://soundcloud.com/alice/track",
      context,
    );
    expect(result).toMatchObject({
      backend: "soundcloud",
      probe: { duration: 30 },
      sources: [{ kind: "direct" }],
    });
  });

  it("builds Twitch's signed VOD HLS URL", async () => {
    const backend = new TwitchProbeBackend(
      vi.fn(async () =>
        Response.json({
          data: {
            video: {
              id: "42",
              title: "Twitch VOD",
              lengthSeconds: 90,
              owner: { displayName: "Alice" },
            },
            videoPlaybackAccessToken: {
              value: "token value",
              signature: "signature",
            },
          },
        }),
      ),
    );
    const result = await backend.probe(
      "https://www.twitch.tv/videos/42",
      context,
    );
    const source = new URL(result.sources[0].url);
    expect(source.pathname).toBe("/vod/42.m3u8");
    expect(source.searchParams.get("sig")).toBe("signature");
  });

  it("extracts X syndication variants", async () => {
    const backend = new XProbeBackend(
      vi.fn(async () =>
        Response.json({
          text: "A status video",
          user: { name: "Alice" },
          mediaDetails: [
            {
              media_url_https: "https://pbs.twimg.com/thumb.jpg",
              video_info: {
                duration_millis: 5000,
                variants: [
                  {
                    content_type: "video/mp4",
                    bitrate: 832000,
                    url: "https://video.twimg.com/ext_tw_video/1/1280x720/video.mp4",
                  },
                ],
              },
            },
          ],
        }),
      ),
    );
    const result = await backend.probe(
      "https://x.com/alice/status/123456789",
      context,
    );
    expect(result).toMatchObject({
      backend: "x",
      probe: { duration: 5 },
      sources: [{ kind: "direct", resolution: "1280x720" }],
    });
  });

  it("resolves live X Spaces through guest GraphQL and stream APIs", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ guest_token: "guest-123" }))
      .mockResolvedValueOnce(
        Response.json({
          data: {
            audioSpace: {
              metadata: {
                state: "Running",
                media_key: "28_123",
                title: "A live Space",
                creator_results: {
                  result: {
                    legacy: {
                      name: "Alice",
                      screen_name: "alice",
                      profile_image_url_https:
                        "https://pbs.twimg.com/profile_images/alice_normal.jpg",
                    },
                  },
                },
              },
              participants: { speakers: [] },
            },
          },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          source: {
            noRedirectPlaybackUrl:
              "https://prod-fastly-us-west-1.video.pscp.tv/Transcoding/v1/hls/audio-space/master.m3u8",
          },
        }),
      );
    const backend = new XProbeBackend(fetcher);
    const result = await backend.probe(
      "https://x.com/i/spaces/1OwxWwQOPlNxQ",
      context,
    );

    expect(result).toMatchObject({
      backend: "x",
      probe: {
        title: "A live Space",
        uploader: "Alice",
        thumbnail: "https://pbs.twimg.com/profile_images/alice_400x400.jpg",
      },
      sources: [
        {
          kind: "hls",
          formatId: "audio-space-hls",
          vcodec: "none",
          acodec: "aac",
        },
      ],
    });
    expect(result.warnings[0]).toContain("live");
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[1][0]).toContain("AudioSpaceById");
    expect(fetcher.mock.calls[2][0]).toBe(
      "https://api.x.com/1.1/live_video_stream/status/28_123",
    );
    expect(fetcher.mock.calls[1][1]?.headers).toMatchObject({
      "x-guest-token": "guest-123",
    });
  });

  it("supports ended video Spaces with replay", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ guest_token: "guest-123" }))
      .mockResolvedValueOnce(
        Response.json({
          data: {
            audioSpace: {
              metadata: {
                state: "Ended",
                is_space_available_for_replay: true,
                media_key: "28_video",
                title: "A video Space",
              },
            },
          },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          source: {
            location:
              "https://prod-video.pscp.tv/Transcoding/v1/hls/video-space/master.m3u8",
          },
        }),
      );

    const result = await new XProbeBackend(fetcher).probe(
      "https://twitter.com/i/spaces/1DXGydznBYWKM",
      context,
    );

    expect(result.sources[0]).toMatchObject({
      kind: "hls",
      formatId: "video-space-hls",
      vcodec: "unknown",
    });
    expect(result.warnings).toEqual([]);
  });

  it("reports upcoming Spaces without requesting playback", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ guest_token: "guest-123" }))
      .mockResolvedValueOnce(
        Response.json({
          data: {
            audioSpace: {
              metadata: { state: "NotStarted", title: "Later" },
            },
          },
        }),
      );
    const backend = new XProbeBackend(fetcher);

    const error = await backend
      .probe("https://x.com/i/spaces/1OwxWwQOPlNxQ", context)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ExtractionFailure);
    expect((error as ExtractionFailure).capability).toMatchObject({
      kind: "unsupported",
      backend: "x",
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("retries public Spaces as a guest when saved X cookies are stale", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          errors: [{ code: 32, message: "Could not authenticate you" }],
        }),
      )
      .mockResolvedValueOnce(Response.json({ guest_token: "fresh-guest" }))
      .mockResolvedValueOnce(
        Response.json({
          data: {
            audioSpace: {
              metadata: {
                state: "Ended",
                is_space_available_for_replay: true,
                media_key: "28_2086536472400973824",
                title: "Recovered public Space",
              },
            },
          },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          source: {
            noRedirectPlaybackUrl:
              "https://prod.video.pscp.tv/replay/audio-space/playlist.m3u8",
          },
        }),
      );
    const cookieProvider = vi.fn(async () => [
      { name: "auth_token", value: "stale-auth", domain: ".x.com" },
      { name: "ct0", value: "stale-csrf", domain: ".x.com" },
    ]);

    const result = await new XProbeBackend(fetcher, cookieProvider).probe(
      "https://x.com/i/spaces/1qKVmyQzBLnxB?s=20",
      context,
    );

    expect(result.probe?.title).toBe("Recovered public Space");
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(fetcher.mock.calls[0][1]?.headers).toMatchObject({
      Cookie: "auth_token=stale-auth; ct0=stale-csrf",
      "x-csrf-token": "stale-csrf",
    });
    expect(fetcher.mock.calls[2][1]?.headers).toMatchObject({
      "x-guest-token": "fresh-guest",
    });
    expect(fetcher.mock.calls[2][1]?.headers).not.toHaveProperty("Cookie");
  });

  it("extracts Instagram and Facebook embedded video URLs", async () => {
    const instagram = new InstagramProbeBackend(
      vi.fn(
        async () =>
          new Response(
            '<meta property="og:video" content="https://scontent.cdninstagram.com/video.mp4"><meta property="og:title" content="Reel">',
          ),
      ),
    );
    const facebook = new FacebookProbeBackend(
      vi.fn(
        async () =>
          new Response(
            '<script>{"playable_url_quality_hd":"https:\\/\\/video.xx.fbcdn.net\\/video.mp4"}</script>',
          ),
      ),
    );
    expect(
      (await instagram.probe("https://www.instagram.com/reel/ABC123/", context))
        .sources[0].url,
    ).toBe("https://scontent.cdninstagram.com/video.mp4");
    expect(
      (await facebook.probe("https://www.facebook.com/reel/123456", context))
        .sources[0].url,
    ).toBe("https://video.xx.fbcdn.net/video.mp4");
  });
});
