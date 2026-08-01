import { describe, expect, it } from "vitest";
import { AdapterRegistryBackend } from "../../../extract/adapters";
import type { SiteAdapter } from "../../../extract/types";

describe("AdapterRegistryBackend", () => {
  it("returns adapter-backed extraction results", async () => {
    const backend = new AdapterRegistryBackend([
      {
        id: "example-site",
        match: (url) => url.hostname === "example.com",
        probe: async (url) => ({
          requestedUrl: url,
          backend: "adapter",
          capability: {
            kind: "fallback",
            reason: "Matched example adapter",
            backend: "adapter",
          },
          probe: null,
          sources: [],
          warnings: [],
        }),
      } satisfies SiteAdapter,
    ]);

    const result = await backend.probe("https://example.com/watch/1", {
      cookiesArgs: () => [],
      depth: 0,
      probeNested: async () => {
        throw new Error("not used");
      },
    });

    expect(result?.backend).toBe("adapter");
    expect(result?.warnings[0]).toContain("example-site");
  });
});
