import { describe, expect, it } from "vitest";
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
    ]);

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
    ]);

    const result = await pipeline.probe("https://example.com/video");
    expect(result.backend).toBe("ytdlp");
    expect(result.warnings).toContain("Fallback result");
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
