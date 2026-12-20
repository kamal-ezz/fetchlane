import { describe, expect, it, vi } from "vitest";
import {
  ExtractionPipeline,
  looksLikeAdCreative,
} from "../../extract/pipeline";
import type { MediaCandidate, PageScan } from "../../extract/page-scan";
import type { ProbeFormat, ProbeResult, YtdlpBin } from "../../services/ytdlp";

function probeResult(): ProbeResult {
  return {
    kind: "video",
    title: "Example",
    uploader: null,
    duration: null,
    thumbnail: null,
    formats: [],
    entries: [],
    originalUrl: "https://example.com/video",
  };
}

const UNSUPPORTED = "yt-dlp failed: ERROR: Unsupported URL: https://x.test/";

function pipelineWith(
  probeUrl: YtdlpBin["probeUrl"],
  guard: (url: string) => Promise<string> = async (url) => url,
  scan: PageScan = { title: null, media: [] },
): ExtractionPipeline {
  return new ExtractionPipeline(
    { probeUrl } as YtdlpBin,
    guard,
    async () => scan,
  );
}

function hls(url: string, pageUrl = "https://player.test/e/1"): MediaCandidate {
  return { url, kind: "hls", source: "script", pageUrl };
}

describe("ExtractionPipeline", () => {
  it("returns the yt-dlp probe as a supported result", async () => {
    const pipeline = pipelineWith(async () => probeResult());

    const result = await pipeline.probe("https://example.com/video");

    expect(result.capability.kind).toBe("supported");
    expect(result.probe?.title).toBe("Example");
    expect(result.warnings).toEqual([]);
  });

  it("guards the URL before invoking yt-dlp", async () => {
    const probeUrl = vi.fn();
    const pipeline = pipelineWith(probeUrl, async () => {
      throw new Error("Local and private network URLs are blocked.");
    });

    await expect(pipeline.probe("http://127.0.0.1/video")).rejects.toThrow(
      /local and private network/i,
    );
    expect(probeUrl).not.toHaveBeenCalled();
  });

  it("classifies a yt-dlp failure instead of throwing", async () => {
    const pipeline = pipelineWith(async () => {
      throw new Error(
        "yt-dlp failed: ERROR: HTTP Error 429: Too Many Requests",
      );
    });

    const result = await pipeline.probe("https://example.com/video");

    expect(result.capability.kind).toBe("blocked");
    expect(result.probe).toBeNull();
    expect(result.warnings[0]).toMatch(/^yt-dlp probe failed: /);
  });

  it("reports an unsupported URL as a capability rather than an error", async () => {
    const pipeline = pipelineWith(async () => {
      throw new Error("yt-dlp failed: ERROR: Unsupported URL: https://x.test/");
    });

    const result = await pipeline.probe("https://x.test/");

    expect(result.capability.kind).toBe("unsupported");
  });

  it("falls back to a stream found by scanning the page", async () => {
    const probeUrl = vi.fn<YtdlpBin["probeUrl"]>(async (url) => {
      if (url === "https://x.test/") throw new Error(UNSUPPORTED);
      return { ...probeResult(), title: "index", originalUrl: url };
    });
    const pipeline = pipelineWith(probeUrl, undefined, {
      title: "Episode 1",
      media: [hls("https://cdn.test/master.m3u8")],
    });

    const result = await pipeline.probe("https://x.test/");

    expect(result.capability.kind).toBe("supported");
    expect(result.requestedUrl).toBe("https://x.test/");
    expect(result.probe).toMatchObject({
      title: "Episode 1",
      originalUrl: "https://cdn.test/master.m3u8",
      referer: "https://player.test/e/1",
    });
    expect(probeUrl).toHaveBeenLastCalledWith("https://cdn.test/master.m3u8", {
      referer: "https://player.test/e/1",
    });
    expect(result.warnings[0]).toMatch(/found a HLS stream/);
  });

  it("scans an unsupported page even when its URL contains restriction keywords", async () => {
    const page =
      "https://example.com/forbidden.html?login=cloudflare&drm=false";
    const pipeline = pipelineWith(
      async (url) => {
        if (url === page) throw new Error(`ERROR: Unsupported URL: ${url}`);
        return { ...probeResult(), originalUrl: url };
      },
      undefined,
      { title: null, media: [hls("https://cdn.test/main.m3u8")] },
    );
    const result = await pipeline.probe(page);
    expect(result.probe?.originalUrl).toBe("https://cdn.test/main.m3u8");
  });

  it("tries the next candidate when one cannot be probed or is unsafe", async () => {
    const probeUrl = vi.fn<YtdlpBin["probeUrl"]>(async (url) => {
      if (url !== "https://cdn.test/good.mp4") throw new Error(UNSUPPORTED);
      return { ...probeResult(), originalUrl: url };
    });
    const guard = async (url: string) => {
      if (url.includes("10.0.0.1")) throw new Error("private address");
      return url;
    };
    const pipeline = pipelineWith(probeUrl, guard, {
      title: null,
      media: [
        hls("http://10.0.0.1/a.m3u8"),
        hls("https://cdn.test/broken.m3u8"),
        { ...hls("https://cdn.test/good.mp4"), kind: "file" },
      ],
    });

    const result = await pipeline.probe("https://x.test/");

    expect(result.probe?.originalUrl).toBe("https://cdn.test/good.mp4");
    expect(probeUrl).not.toHaveBeenCalledWith(
      "http://10.0.0.1/a.m3u8",
      expect.anything(),
    );
  });

  it("stops at a DRM-protected stream instead of trying other candidates", async () => {
    const probeUrl = vi.fn<YtdlpBin["probeUrl"]>(async (url) => {
      if (url === "https://x.test/") throw new Error(UNSUPPORTED);
      throw new Error("yt-dlp failed: ERROR: This video is DRM protected");
    });
    const pipeline = pipelineWith(probeUrl, undefined, {
      title: null,
      media: [hls("https://cdn.test/a.m3u8"), hls("https://cdn.test/b.m3u8")],
    });

    const result = await pipeline.probe("https://x.test/");

    expect(result.capability.kind).toBe("drm");
    expect(probeUrl).toHaveBeenCalledTimes(2);
  });

  it("keeps the original failure when the scan finds nothing", async () => {
    const pipeline = pipelineWith(async () => {
      throw new Error(UNSUPPORTED);
    });

    const result = await pipeline.probe("https://x.test/");

    expect(result.capability.kind).toBe("unsupported");
    expect(result.probe).toBeNull();
  });

  it.each([403, 429])(
    "stops on a real HTTP %s despite keywords in the URL",
    async (status) => {
      const scanner = vi.fn();
      const pipeline = new ExtractionPipeline(
        {
          probeUrl: async () => {
            throw new Error(
              `ERROR: https://x.test/login?cookie=secret HTTP Error ${status}`,
            );
          },
        } as unknown as YtdlpBin,
        async (url) => url,
        scanner,
      );

      const result = await pipeline.probe("https://x.test/");
      expect(result.capability.title).toContain(`HTTP ${status}`);
      expect(result.warnings.join(" ")).not.toContain("secret");
      expect(scanner).not.toHaveBeenCalled();
    },
  );

  it("skips a candidate that probes as an ad banner", async () => {
    const probeUrl = vi.fn<YtdlpBin["probeUrl"]>(async (url) => {
      if (url === "https://x.test/") throw new Error(UNSUPPORTED);
      const resolution = url.includes("ad") ? "970x90" : "1280x720";
      return {
        ...probeResult(),
        originalUrl: url,
        formats: [{ ...format(), resolution }],
      };
    });
    const pipeline = pipelineWith(probeUrl, undefined, {
      title: null,
      media: [hls("https://cdn.test/ad.m3u8"), hls("https://cdn.test/ep.m3u8")],
    });

    const result = await pipeline.probe("https://x.test/");

    expect(result.probe?.originalUrl).toBe("https://cdn.test/ep.m3u8");
  });
});

describe("looksLikeAdCreative", () => {
  it.each([
    [["970x90"], true],
    [["728x90", "1456x180"], true],
    [["160x100"], true],
    [["1280x720"], false],
    [["970x90", "1280x720"], false],
    [["480x640"], false],
    [[null], false],
  ])("treats %j as ad: %s", (resolutions, expected) => {
    expect(
      looksLikeAdCreative({
        ...probeResult(),
        formats: resolutions.map((resolution) => ({ ...format(), resolution })),
      }),
    ).toBe(expected);
  });

  it("ignores audio-only formats", () => {
    expect(
      looksLikeAdCreative({
        ...probeResult(),
        formats: [
          { ...format(), vcodec: "none", resolution: "audio only" },
          { ...format(), resolution: "1920x1080" },
        ],
      }),
    ).toBe(false);
  });
});

function format(): ProbeFormat {
  return {
    formatId: "0",
    ext: "mp4",
    resolution: null,
    fps: null,
    vcodec: "avc1",
    acodec: "mp4a",
    filesize: null,
    filesizeApprox: null,
    tbr: null,
    abr: null,
    note: null,
    protocol: "https",
  };
}
