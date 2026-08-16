import { describe, expect, it, vi } from "vitest";
import { ExtractionPipeline } from "../../extract/pipeline";
import type { ProbeResult, YtdlpBin } from "../../services/ytdlp";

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

function pipelineWith(
  probeUrl: YtdlpBin["probeUrl"],
  guard: (url: string) => Promise<string> = async (url) => url,
): ExtractionPipeline {
  return new ExtractionPipeline({ probeUrl } as YtdlpBin, guard);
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
});
