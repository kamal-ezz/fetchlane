import { describe, expect, it, vi } from "vitest";
import { ExtractionPipeline } from "../../extract/pipeline";
import {
  ExtractionFailure,
  type ExtractionBackendModule,
} from "../../extract/types";

describe("ExtractionPipeline", () => {
  it("returns the first backend result", async () => {
    const pipeline = new ExtractionPipeline(
      [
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
      ],
      async (url) => url,
    );

    const result = await pipeline.probe("https://example.com/video");
    expect(result.backend).toBe("ytdlp");
    expect(result.capability.kind).toBe("supported");
  });

  it("skips backends that cannot handle the URL", async () => {
    const pipeline = new ExtractionPipeline(
      [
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
            capability: {
              kind: "fallback",
              reason: "Fallback result",
              backend: "ytdlp",
            },
            probe: null,
            sources: [],
            warnings: ["Fallback result"],
          }),
        } satisfies ExtractionBackendModule,
      ],
      async (url) => url,
    );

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

  it("retries only transient browser blocks with backoff", async () => {
    const probe = vi
      .fn<ExtractionBackendModule["probe"]>()
      .mockRejectedValueOnce(
        new ExtractionFailure("Access blocked", {
          kind: "blocked",
          reason: "Transient challenge",
          backend: "browser",
        }),
      )
      .mockRejectedValueOnce(
        new ExtractionFailure("Access blocked", {
          kind: "blocked",
          reason: "Transient challenge",
          backend: "browser",
        }),
      )
      .mockResolvedValue({
        requestedUrl: "https://example.com/video",
        backend: "browser",
        capability: { kind: "fallback", reason: null, backend: "browser" },
        probe: null,
        sources: [],
        warnings: [],
      });
    const wait = vi.fn(async () => {});
    const pipeline = new ExtractionPipeline(
      [{ id: "browser", canHandle: () => true, probe }],
      async (url) => url,
      wait,
    );

    const result = await pipeline.probe("https://example.com/video");

    expect(probe).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenNthCalledWith(1, 500);
    expect(wait).toHaveBeenNthCalledWith(2, 1000);
    expect(result.warnings).toContain(
      "Browser probing recovered after 2 retries.",
    );
  });

  it("does not retry browser authentication failures", async () => {
    const probe = vi.fn(async () => {
      throw new ExtractionFailure("Login required", {
        kind: "auth",
        reason: "Authentication required",
        backend: "browser",
      });
    });
    const wait = vi.fn(async () => {});
    const pipeline = new ExtractionPipeline(
      [{ id: "browser", canHandle: () => true, probe }],
      async (url) => url,
      wait,
    );

    await pipeline.probe("https://example.com/video");

    expect(probe).toHaveBeenCalledOnce();
    expect(wait).not.toHaveBeenCalled();
  });
});
