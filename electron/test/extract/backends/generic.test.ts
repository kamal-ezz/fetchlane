import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GenericProbeBackend,
  mediaResponseSize,
} from "../../../extract/backends/generic";

vi.mock("../../../core/url-security", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../core/url-security")>()),
  assertSafeProbeUrl: async (url: string) => url,
}));

describe("GenericProbeBackend", () => {
  const originalFetch = globalThis.fetch;
  const ctx = {
    cookiesArgs: () => [],
    depth: 0,
    probeNested: async () => {
      throw new Error("not used");
    },
  };

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("treats direct media responses as downloadable sources", async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response("", {
          status: 200,
          headers: {
            "content-type": "video/mp4",
            "content-length": "4096",
          },
        }),
    ) as typeof fetch;

    const backend = new GenericProbeBackend();
    const result = await backend.probe(
      "https://cdn.example.com/video.mp4",
      ctx,
    );

    expect(result?.backend).toBe("generic");
    expect(result?.sources[0]?.kind).toBe("direct");
    expect(result?.probe?.formats[0]?.ext).toBe("mp4");
    expect(result?.probe?.formats[0]?.filesize).toBe(4096);
  });

  it("extracts manifest and direct sources from HTML", async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          `
          <html>
            <head>
              <title>Sample Clip</title>
              <meta property="og:image" content="https://img.example.com/thumb.jpg" />
            </head>
            <body>
              <video src="/media/video.m3u8"></video>
              <source src="https://cdn.example.com/fallback.mp4" />
            </body>
          </html>
        `,
          {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          },
        ),
    ) as typeof fetch;

    const backend = new GenericProbeBackend();
    const result = await backend.probe("https://example.com/watch/123", ctx);

    expect(result?.probe?.title).toBe("Sample Clip");
    expect(result?.probe?.thumbnail).toBe("https://img.example.com/thumb.jpg");
    expect(result?.sources.map((source) => source.kind)).toEqual([
      "hls",
      "direct",
    ]);
    expect(result?.capability.kind).toBe("fallback");
  });

  it.each([
    ["bytes 0-1023/8192", "1024", 8192],
    [null, "4096", 4096],
    ["bytes 0-1023/*", "1024", 1024],
    [null, "unknown", null],
  ])(
    "reads media size from range %s and length %s",
    (contentRange, contentLength, expected) => {
      expect(mediaResponseSize(contentRange, contentLength)).toBe(expected);
    },
  );
});
