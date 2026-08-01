import { describe, expect, it } from "vitest";
import { ExtractionPipeline } from "../../extract/pipeline";
import type { ExtractionBackendModule } from "../../extract/types";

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
        id: "adapter",
        canHandle: () => true,
        probe: async () => ({
          requestedUrl: "https://example.com/video",
          backend: "adapter",
          capability: { kind: "fallback", reason: "Matched site adapter", backend: "adapter" },
          probe: null,
          sources: [],
          warnings: ["Adapter fallback"],
        }),
      } satisfies ExtractionBackendModule,
    ]);

    const result = await pipeline.probe("https://example.com/video");
    expect(result.backend).toBe("adapter");
    expect(result.warnings).toContain("Adapter fallback");
  });
});
