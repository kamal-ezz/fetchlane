import { type Dispatcher, Response } from "undici";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HostResolutionError } from "../core/url-security";
import {
  DirectDownloadError,
  isRetryableDirectDownloadError,
} from "../services/direct-download-error";
import {
  fetchDirectDownload,
  hlsDownloadHeaders,
} from "../services/direct-download-http";
import {
  HlsFallbackError,
  hlsDownloadHttpError,
} from "../services/hls-download-error";
import type { HlsRequestSession } from "../services/hls-download.types";

const fetchMock = vi.hoisted(() => vi.fn());

vi.mock("undici", async (importOriginal) => ({
  ...(await importOriginal<typeof import("undici")>()),
  fetch: fetchMock,
}));

beforeEach(() => {
  fetchMock.mockReset();
});

function requestSession(fetch: HlsRequestSession["fetch"]): HlsRequestSession {
  return {
    userAgent: "Fetchlane Browser",
    fetch,
  };
}

describe("HLS browser request session", () => {
  it("uses the browser user agent when no sealed context is available", async () => {
    const headers = await hlsDownloadHeaders(
      "https://media.example.com/video.m3u8",
      null,
      requestSession(vi.fn()),
    );

    expect(headers.get("user-agent")).toBe("Fetchlane Browser");
  });

  it("leaves cookie selection to the authenticated Chromium session", async () => {
    const headers = await hlsDownloadHeaders(
      "https://media.example.com/video.m3u8",
      {
        origin: "https://media.example.com",
        headers: new Headers({ Cookie: "stale=secret" }),
      },
      requestSession(vi.fn()),
    );

    expect(headers.has("cookie")).toBe(false);
  });

  it("does not replay a page origin through Chromium", async () => {
    const headers = await hlsDownloadHeaders(
      "https://media.example.com/video.m3u8",
      {
        origin: "https://media.example.com",
        headers: new Headers({
          Origin: "https://watch.example.com",
          Referer: "https://watch.example.com/video",
        }),
      },
      requestSession(vi.fn()),
    );

    expect(headers.has("origin")).toBe(false);
    expect(headers.get("referer")).toBe("https://watch.example.com/video");
  });

  it("strips captured credentials before a cross-origin session request", async () => {
    const headers = await hlsDownloadHeaders(
      "https://cdn.example.net/segment.ts",
      {
        origin: "https://watch.example.com",
        headers: new Headers({
          Authorization: "Bearer page-secret",
          Cookie: "page=secret",
          Referer: "https://watch.example.com/video",
          "User-Agent": "Captured Browser",
        }),
      },
      requestSession(vi.fn()),
    );

    expect(headers.has("authorization")).toBe(false);
    expect(headers.has("cookie")).toBe(false);
    expect(headers.get("referer")).toBe("https://watch.example.com/video");
    expect(headers.get("user-agent")).toBe("Captured Browser");
  });

  it("does not send captured cookies when the target has no scoped cookies", async () => {
    const headers = await hlsDownloadHeaders(
      "https://unrelated.example/segment.ts",
      {
        origin: "https://watch.example.com",
        headers: new Headers({ Cookie: "page=secret" }),
      },
      requestSession(vi.fn()),
    );

    expect(headers.has("cookie")).toBe(false);
  });

  it("refreshes scoped cookies when an HLS resource redirects", async () => {
    const sessionFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://1.1.1.1/segment.ts" },
        }),
      )
      .mockResolvedValueOnce(new Response("media", { status: 200 }));

    const response = await fetchDirectDownload(
      "https://93.184.216.34/segment.ts",
      new Headers({ Cookie: "origin=secret", Range: "bytes=0-4" }),
      new AbortController().signal,
      {} as Dispatcher,
      requestSession(sessionFetch),
    );

    const redirectedHeaders = new Headers(
      sessionFetch.mock.calls[1][1].headers,
    );
    expect(sessionFetch.mock.calls[1][0]).toBe("https://1.1.1.1/segment.ts");
    expect(redirectedHeaders.has("cookie")).toBe(false);
    expect(redirectedHeaders.get("range")).toBe("bytes=0-4");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.url).toBe("https://1.1.1.1/segment.ts");
  });
});

describe("HLS authorization errors", () => {
  it.each([401, 403])("marks HTTP %s for yt-dlp fallback", async (status) => {
    await expect(
      hlsDownloadHttpError(new Response(null, { status })),
    ).resolves.toBeInstanceOf(HlsFallbackError);
  });

  it("keeps other HTTP failures in the native error path", async () => {
    await expect(
      hlsDownloadHttpError(new Response(null, { status: 404 })),
    ).resolves.toBeInstanceOf(DirectDownloadError);
  });
});

describe("retry classification", () => {
  it.each([
    {
      case: "a transient hostname resolution failure",
      error: new HostResolutionError("The URL hostname could not be resolved."),
      retryable: true,
    },
    {
      case: "a blocked private address",
      error: new Error(
        "The URL resolves to a local or private network address.",
      ),
      retryable: false,
    },
    {
      case: "a permanent download error",
      error: new DirectDownloadError("Unsupported range.", false),
      retryable: false,
    },
  ])("treats $case as retryable=$retryable", ({ error, retryable }) => {
    expect(isRetryableDirectDownloadError(error)).toBe(retryable);
  });
});
