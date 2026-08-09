import { beforeEach, describe, expect, it, vi } from "vitest";

const setPermissionCheckHandler = vi.fn();
const setPermissionRequestHandler = vi.fn();
const setDevicePermissionHandler = vi.fn();
const onBeforeRequest = vi.fn();
const on = vi.fn();
const getCookies = vi.fn(() => Promise.resolve([]));
const fetch = vi.fn();
const browserSession = {
  setPermissionCheckHandler,
  setPermissionRequestHandler,
  setDevicePermissionHandler,
  webRequest: { onBeforeRequest },
  on,
  getUserAgent: () => "Fetchlane Browser",
  cookies: { get: getCookies },
};
const requestSession = {
  fetch,
};
const fromPartition = vi.fn((partition: string) =>
  partition === "persist:fetchlane-browser" ? browserSession : requestSession,
);

vi.mock("electron", () => ({
  session: { fromPartition },
}));

describe("built-in browser session", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    // clearAllMocks leaves queued mockResolvedValueOnce values in place, so one
    // failing test would otherwise hand its unconsumed response to the next.
    fetch.mockReset();
    getCookies.mockReset().mockResolvedValue([]);
  });

  it("reuses one secured persistent session", async () => {
    const { getBuiltinBrowserSession } = await import(
      "../../../services/builtin-browser-session"
    );

    const first = getBuiltinBrowserSession();
    const second = getBuiltinBrowserSession();

    expect(first).toBe(second);
    expect(fromPartition).toHaveBeenCalledOnce();
    expect(fromPartition).toHaveBeenCalledWith("persist:fetchlane-browser", {
      cache: true,
    });
    expect(setPermissionCheckHandler).toHaveBeenCalledOnce();
    expect(setPermissionRequestHandler).toHaveBeenCalledOnce();
    expect(setDevicePermissionHandler).toHaveBeenCalledOnce();
    expect(onBeforeRequest).toHaveBeenCalledOnce();
    expect(on).toHaveBeenCalledWith("will-download", expect.any(Function));
  });

  it("creates an authenticated Chromium request session", async () => {
    const { getBuiltinBrowserRequestSession } = await import(
      "../../../services/builtin-browser-session"
    );
    const requestSession = getBuiltinBrowserRequestSession();
    const signal = new AbortController().signal;
    fetch.mockResolvedValueOnce(new Response(null, { status: 200 }));

    await requestSession.fetch("https://93.184.216.34/video.m3u8", {
      headers: { Referer: "https://media.example.com/watch" },
      signal,
    });

    expect(requestSession.userAgent).toBe("Fetchlane Browser");
    expect(fromPartition).toHaveBeenCalledWith("fetchlane-hls", {
      cache: false,
    });
    expect(fetch).toHaveBeenCalledWith("https://93.184.216.34/video.m3u8", {
      headers: { referer: "https://media.example.com/" },
      signal,
      credentials: "include",
      redirect: "manual",
      bypassCustomProtocolHandlers: true,
    });
  });

  it.each([
    {
      case: "reduces a cross-origin referer to its origin",
      url: "https://93.184.216.34/video.m3u8",
      referer: "https://watch.example.com/video?token=secret",
      sent: "https://watch.example.com/",
    },
    {
      case: "keeps a same-origin referer intact",
      url: "https://93.184.216.34/video.m3u8",
      referer: "https://93.184.216.34/watch?token=secret",
      sent: "https://93.184.216.34/watch?token=secret",
    },
    {
      case: "drops a referer downgraded to an insecure target",
      url: "http://93.184.216.34/video.m3u8",
      referer: "https://watch.example.com/video",
      sent: undefined,
    },
  ])(
    "$case so Chromium does not cancel the request",
    async ({ url, referer, sent }) => {
      const { getBuiltinBrowserRequestSession } = await import(
        "../../../services/builtin-browser-session"
      );
      const authenticatedSession = getBuiltinBrowserRequestSession();
      fetch.mockResolvedValueOnce(new Response(null, { status: 200 }));

      await authenticatedSession.fetch(url, { headers: { Referer: referer } });

      expect(fetch.mock.calls[0][1].headers.referer).toBe(sent);
    },
  );

  it("does not resolve DNS per request", async () => {
    const { getBuiltinBrowserRequestSession } = await import(
      "../../../services/builtin-browser-session"
    );
    const authenticatedSession = getBuiltinBrowserRequestSession();
    fetch.mockResolvedValueOnce(new Response(null, { status: 200 }));

    // .invalid never resolves, so reaching fetch at all proves no lookup ran.
    await authenticatedSession.fetch("https://media.invalid/video.m3u8", {});

    expect(fetch).toHaveBeenCalledOnce();
  });

  it("still rejects a private-network target", async () => {
    const { getBuiltinBrowserRequestSession } = await import(
      "../../../services/builtin-browser-session"
    );
    const authenticatedSession = getBuiltinBrowserRequestSession();

    await expect(
      authenticatedSession.fetch("http://127.0.0.1/video.m3u8", {}),
    ).rejects.toThrow(/local|private/i);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("hydrates the source page rather than the referer sent to Chromium", async () => {
    const { getBuiltinBrowserRequestSession } = await import(
      "../../../services/builtin-browser-session"
    );
    const hydrate = vi.fn(() => Promise.resolve());
    const authenticatedSession = getBuiltinBrowserRequestSession(hydrate);
    fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
    fetch.mockResolvedValueOnce(new Response(null, { status: 200 }));

    await authenticatedSession.fetch("https://93.184.216.34/video.m3u8", {
      headers: { Referer: "https://watch.example.com/video" },
    });

    expect(hydrate).toHaveBeenCalledWith(
      "https://watch.example.com/video",
      undefined,
    );
    expect(fetch.mock.calls[0][1].headers.referer).toBe(
      "https://watch.example.com/",
    );
  });

  it("copies matching browser cookies into the isolated request session", async () => {
    const { getBuiltinBrowserRequestSession } = await import(
      "../../../services/builtin-browser-session"
    );
    const authenticatedSession = getBuiltinBrowserRequestSession();
    getCookies.mockResolvedValueOnce([
      { name: "session", value: "secret" },
      { name: "clearance", value: "proof" },
    ]);
    fetch.mockResolvedValueOnce(new Response(null, { status: 200 }));

    await authenticatedSession.fetch("https://93.184.216.34/video.m3u8", {});

    expect(getCookies).toHaveBeenCalledWith({
      url: "https://93.184.216.34/video.m3u8",
    });
    expect(fetch).toHaveBeenCalledWith(
      "https://93.184.216.34/video.m3u8",
      expect.objectContaining({
        headers: { cookie: "session=secret; clearance=proof" },
      }),
    );
  });

  it.each([401, 403])(
    "hydrates the page and retries once after HTTP %s",
    async (status) => {
      const { getBuiltinBrowserRequestSession } = await import(
        "../../../services/builtin-browser-session"
      );
      const hydrate = vi.fn(() => Promise.resolve());
      const authenticatedSession = getBuiltinBrowserRequestSession(hydrate);
      fetch.mockResolvedValueOnce(new Response(null, { status }));
      fetch.mockResolvedValueOnce(new Response(null, { status: 200 }));

      const response = await authenticatedSession.fetch(
        "https://93.184.216.34/video.m3u8",
        { headers: { Referer: "https://watch.example.com/" } },
      );

      expect(response.status).toBe(200);
      expect(hydrate).toHaveBeenCalledOnce();
      expect(hydrate).toHaveBeenCalledWith(
        "https://watch.example.com/",
        undefined,
      );
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );

  it("surfaces a Chromium client block without hydrating or retrying", async () => {
    const { getBuiltinBrowserRequestSession } = await import(
      "../../../services/builtin-browser-session"
    );
    const hydrate = vi.fn(() => Promise.resolve());
    const authenticatedSession = getBuiltinBrowserRequestSession(hydrate);
    fetch.mockRejectedValueOnce(new TypeError("net::ERR_BLOCKED_BY_CLIENT"));

    await expect(
      authenticatedSession.fetch("https://93.184.216.34/video.m3u8", {
        headers: { Referer: "https://watch.example.com/" },
      }),
    ).rejects.toThrow("net::ERR_BLOCKED_BY_CLIENT");
    expect(hydrate).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("does not hydrate unrelated HTTP failures", async () => {
    const { getBuiltinBrowserRequestSession } = await import(
      "../../../services/builtin-browser-session"
    );
    const hydrate = vi.fn(() => Promise.resolve());
    const authenticatedSession = getBuiltinBrowserRequestSession(hydrate);
    fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));

    const response = await authenticatedSession.fetch(
      "https://93.184.216.34/video.m3u8",
      { headers: { Referer: "https://watch.example.com/video" } },
    );

    expect(response.status).toBe(404);
    expect(hydrate).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("does not cancel native HTTP requests in the session guard", async () => {
    const { getBuiltinBrowserRequestSession } = await import(
      "../../../services/builtin-browser-session"
    );
    const requestSession = getBuiltinBrowserRequestSession();
    const guard = onBeforeRequest.mock.calls[0][0];
    const callback = vi.fn();
    fetch.mockImplementationOnce(async (url: string) => {
      guard(
        {
          url,
          resourceType: "other",
        },
        callback,
      );
      return new Response(null, { status: 200 });
    });

    await requestSession.fetch("https://93.184.216.34/video.m3u8", {});

    expect(callback).toHaveBeenCalledWith({ cancel: false });
  });

  it("leaves HTTP address validation to the safe proxy", async () => {
    const { getBuiltinBrowserSession } = await import(
      "../../../services/builtin-browser-session"
    );
    getBuiltinBrowserSession();
    const guard = onBeforeRequest.mock.calls[0][0];
    const callback = vi.fn();

    guard(
      {
        url: "http://127.0.0.1/private",
        resourceType: "other",
      },
      callback,
    );

    expect(callback).toHaveBeenCalledWith({ cancel: false });
  });

  it("blocks non-HTTP navigations", async () => {
    const { getBuiltinBrowserSession } = await import(
      "../../../services/builtin-browser-session"
    );
    getBuiltinBrowserSession();
    const guard = onBeforeRequest.mock.calls[0][0];
    const callback = vi.fn();

    guard(
      {
        url: "file:///etc/passwd",
        resourceType: "mainFrame",
      },
      callback,
    );

    expect(callback).toHaveBeenCalledWith({ cancel: true });
  });
});
