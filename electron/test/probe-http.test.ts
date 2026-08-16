import { afterEach, describe, expect, it, vi } from "vitest";
import { probeFetch } from "../services/probe-http";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("probeFetch", () => {
  it("blocks redirects into a private network", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1/admin" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(probeFetch("https://93.184.216.34/video")).rejects.toThrow(
      /local and private network/i,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("follows redirects between public addresses", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://1.1.1.1/video" },
        }),
      )
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await probeFetch("https://93.184.216.34/video");
    await expect(response.text()).resolves.toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("removes site context headers on a cross-origin redirect", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://1.1.1.1/video" },
        }),
      )
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await probeFetch("https://93.184.216.34/video", {
      headers: {
        Cookie: "session=secret",
        Origin: "https://93.184.216.34",
        Referer: "https://93.184.216.34/watch",
      },
    });

    const redirected = new Headers(fetchMock.mock.calls[1][1]?.headers);
    expect(redirected.has("cookie")).toBe(false);
    expect(redirected.has("origin")).toBe(false);
    expect(redirected.has("referer")).toBe(false);
  });
});
