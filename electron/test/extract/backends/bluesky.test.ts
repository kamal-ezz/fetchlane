import { describe, expect, it, vi } from "vitest";
import { BlueskyProbeBackend } from "../../../extract/backends/bluesky";
import { ExtractionFailure } from "../../../extract/types";

const context = {
  depth: 0,
  probeNested: async () => {
    throw new Error("not used");
  },
};

function postResponse(embed: Record<string, unknown>): Response {
  return new Response(
    JSON.stringify({
      thread: {
        post: {
          uri: "at://alice.bsky.social/app.bsky.feed.post/3abc",
          author: {
            did: "did:plc:alice",
            handle: "alice.bsky.social",
            displayName: "Alice",
          },
          record: {
            text: "A native Bluesky video",
            createdAt: "2026-08-01T12:00:00.000Z",
          },
          embed,
        },
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("BlueskyProbeBackend", () => {
  it.each([
    "https://bsky.app/profile/alice.bsky.social/post/3abc",
    "https://www.bsky.app/profile/alice.bsky.social/post/3abc",
    "https://main.bsky.dev/profile/alice.bsky.social/post/3abc",
  ])("handles Bluesky post URLs: %s", (url) => {
    const backend = new BlueskyProbeBackend();
    expect(backend.canHandle(new URL(url))).toBe(true);
  });

  it.each([
    "https://bsky.app/profile/alice.bsky.social",
    "https://bsky.app/profile/%/post/3abc",
    "https://bsky.app.example.com/profile/alice/post/3abc",
    "https://example.com/profile/alice/post/3abc",
  ])("declines non-post URLs: %s", (url) => {
    const backend = new BlueskyProbeBackend();
    expect(backend.canHandle(new URL(url))).toBe(false);
  });

  it("extracts a native HLS video from the public post API", async () => {
    const fetcher = vi.fn(async () =>
      postResponse({
        $type: "app.bsky.embed.video#view",
        playlist:
          "https://video.bsky.app/watch/did:plc:alice/3abc/playlist.m3u8",
        thumbnail:
          "https://video.bsky.app/watch/did:plc:alice/3abc/thumbnail.jpg",
      }),
    );
    const backend = new BlueskyProbeBackend(fetcher);
    const requestedUrl = "https://bsky.app/profile/alice.bsky.social/post/3abc";

    const result = await backend.probe(requestedUrl, context);

    const apiUrl = new URL(fetcher.mock.calls[0][0]);
    expect(apiUrl.origin + apiUrl.pathname).toBe(
      "https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread",
    );
    expect(apiUrl.searchParams.get("uri")).toBe(
      "at://alice.bsky.social/app.bsky.feed.post/3abc",
    );
    expect(apiUrl.searchParams.get("depth")).toBe("0");
    expect(apiUrl.searchParams.get("parentHeight")).toBe("0");
    expect(result).toMatchObject({
      backend: "bluesky",
      capability: { kind: "supported", backend: "bluesky" },
      probe: {
        kind: "video",
        title: "A native Bluesky video",
        uploader: "Alice",
        thumbnail:
          "https://video.bsky.app/watch/did:plc:alice/3abc/thumbnail.jpg",
        originalUrl: requestedUrl,
      },
      sources: [
        {
          kind: "hls",
          formatId: "hls",
          url: "https://video.bsky.app/watch/did:plc:alice/3abc/playlist.m3u8",
        },
      ],
    });
  });

  it("extracts record-with-media videos", async () => {
    const fetcher = vi.fn(async () =>
      postResponse({
        $type: "app.bsky.embed.recordWithMedia#view",
        media: {
          $type: "app.bsky.embed.video#view",
          playlist:
            "https://video.bsky.app/watch/did:plc:alice/3abc/playlist.m3u8",
        },
      }),
    );
    const backend = new BlueskyProbeBackend(fetcher);

    const result = await backend.probe(
      "https://bsky.app/profile/alice.bsky.social/post/3abc",
      context,
    );

    expect(result.sources).toEqual([
      expect.objectContaining({ kind: "hls", formatId: "hls" }),
    ]);
  });

  it("reports posts without native video as unsupported", async () => {
    const backend = new BlueskyProbeBackend(
      vi.fn(async () => postResponse({ $type: "app.bsky.embed.images#view" })),
    );

    const error = await backend
      .probe("https://bsky.app/profile/alice.bsky.social/post/3abc", context)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ExtractionFailure);
    expect((error as ExtractionFailure).capability).toMatchObject({
      kind: "unsupported",
      backend: "bluesky",
    });
  });
});
