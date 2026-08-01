import { describe, expect, it, vi } from "vitest";
import { createProbePipeline, DEFAULT_PROBE_ORDER } from "../../extract/create-pipeline";
import { ExtractionPipeline } from "../../extract/pipeline";
import type { ExtractionBackendModule } from "../../extract/types";
import type { YtdlpBin } from "../../services/ytdlp";

describe("ExtractionPipeline", () => {
  it("returns the first backend result", async () => {
    const pipeline = new ExtractionPipeline([
      {
        id: "ytdlp",
        canHandle: () => true,
        probe: async () => ({
          requestedUrl: "https://example.com/video",
          backend: "ytdlp",
          capability: { kind: "supported", reason: null, backend: "ytdlp" },
          probe: null,
          sources: [],
          warnings: [],
        }),
      } satisfies ExtractionBackendModule,
    ], async (url) => url);

    const result = await pipeline.probe("https://example.com/video");
    expect(result.backend).toBe("ytdlp");
    expect(result.capability.kind).toBe("supported");
  });

  it("skips backends that cannot handle the URL", async () => {
    const pipeline = new ExtractionPipeline([
      {
        id: "generic",
        canHandle: () => false,
        probe: async () => null,
      } satisfies ExtractionBackendModule,
      {
        id: "ytdlp",
        canHandle: () => true,
        probe: async () => ({
          requestedUrl: "https://example.com/video",
          backend: "ytdlp",
          capability: { kind: "fallback", reason: "Fallback result", backend: "ytdlp" },
          probe: null,
          sources: [],
          warnings: ["Fallback result"],
        }),
      } satisfies ExtractionBackendModule,
    ], async (url) => url);

    const result = await pipeline.probe("https://example.com/video");
    expect(result.backend).toBe("ytdlp");
    expect(result.warnings).toContain("Fallback result");
  });

  it("guards the initial URL before invoking a backend", async () => {
    const probe = vi.fn();
    const pipeline = new ExtractionPipeline(
      [{ id: "generic", canHandle: () => true, probe }],
      async () => {
        throw new Error("Local and private network URLs are blocked.");
      },
    );

    await expect(pipeline.probe("http://127.0.0.1/video")).rejects.toThrow(
      /local and private network/i,
    );
    expect(probe).not.toHaveBeenCalled();
  });

  it("guards URLs discovered during nested probing", async () => {
    const guard = vi.fn(async (url: string) => {
      if (url.includes("127.0.0.1")) {
        throw new Error("Local and private network URLs are blocked.");
      }
      return url;
    });
    const pipeline = new ExtractionPipeline(
      [
        {
          id: "ajax",
          canHandle: () => true,
          probe: async (_url, context) =>
            context.probeNested("http://127.0.0.1/embed", {
              skipBackends: ["ajax"],
            }),
        },
      ],
      guard,
    );

    await expect(pipeline.probe("https://example.com/video")).rejects.toThrow(
      /local and private network/i,
    );
    expect(guard).toHaveBeenCalledTimes(2);
  });

  it("uses the declared backend order", () => {
    const pipeline = createProbePipeline({ ytdlp: {} as YtdlpBin });
    expect(pipeline.backendOrder).toEqual(DEFAULT_PROBE_ORDER);
  });

  it("accepts a focused backend order", () => {
    const pipeline = createProbePipeline({
      ytdlp: {} as YtdlpBin,
      order: ["generic", "browser"],
    });
    expect(pipeline.backendOrder).toEqual(["generic", "browser"]);
  });
});
