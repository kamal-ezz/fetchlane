import { describe, expect, it } from "vitest";
import {
  asPlaylistItems,
  validateJobSpec,
} from "../../core/validation/job-spec";

describe("job spec validation", () => {
  const spec = {
    url: "https://example.com/video",
    outputDir: "/tmp/downloads",
    extraArgs: [],
    networkOptions: {
      retries: 3,
      concurrentFragments: 4,
      rateLimit: " 5M ",
      proxy: " http://proxy.example ",
    },
    collection: {
      sourceUrl: " https://example.com/playlist ",
      title: "A playlist",
      index: 2,
      total: 4,
    },
  };

  it("normalizes a valid job spec", () => {
    expect(
      validateJobSpec({
        url: " https://example.com/watch?v=1 ",
        format: "",
        outputTemplate: "%(title)s.%(ext)s",
        outputDir: "/tmp/downloads",
        presetId: null,
        extraArgs: ["--merge-output-format", "mp4"],
        title: "Example",
        playlistItems: "1-3,5",
      }),
    ).toEqual({
      url: "https://example.com/watch?v=1",
      format: null,
      outputTemplate: "%(title)s.%(ext)s",
      outputDir: "/tmp/downloads",
      presetId: null,
      extraArgs: ["--merge-output-format", "mp4"],
      title: "Example",
      playlistItems: "1-3,5",
    });
  });

  it("validates playlist ranges", () => {
    expect(asPlaylistItems("1-2,4,8-10")).toBe("1-2,4,8-10");
    expect(() => asPlaylistItems("1; rm -rf")).toThrow(
      "playlistItems must look like",
    );
  });

  it("rejects relative output directories", () => {
    expect(() =>
      validateJobSpec({
        url: "https://example.com",
        outputDir: "downloads",
        extraArgs: [],
      }),
    ).toThrow("outputDir must be an absolute path");
  });

  it("normalizes per-job network and collection metadata", () => {
    expect(validateJobSpec(spec)).toMatchObject({
      networkOptions: {
        retries: 3,
        concurrentFragments: 4,
        rateLimit: "5M",
        proxy: "http://proxy.example",
      },
      collection: {
        sourceUrl: "https://example.com/playlist",
        title: "A playlist",
        index: 2,
        total: 4,
      },
    });
  });

  it("allows omitted or null additive fields", () => {
    expect(
      validateJobSpec({ ...spec, networkOptions: null, collection: null }),
    ).toMatchObject({ networkOptions: null, collection: null });
    const legacy = validateJobSpec({
      url: spec.url,
      outputDir: spec.outputDir,
      extraArgs: [],
    });
    expect(legacy).not.toHaveProperty("networkOptions");
    expect(legacy).not.toHaveProperty("collection");
  });

  it.each(["ytdlp", "direct", "hls"] as const)(
    "accepts the %s download engine",
    (downloadEngine) => {
      expect(validateJobSpec({ ...spec, downloadEngine })).toMatchObject({
        downloadEngine,
      });
    },
  );

  it("accepts only structurally valid sealed request contexts", () => {
    expect(
      validateJobSpec({ ...spec, requestContext: "v1:YWJjZA==" }),
    ).toMatchObject({ requestContext: "v1:YWJjZA==" });
    expect(() =>
      validateJobSpec({ ...spec, requestContext: "plain-text-cookie" }),
    ).toThrow("valid sealed context");
  });

  it.each([
    { index: 0 },
    { index: 5 },
    { total: 100_001 },
    { sourceUrl: "" },
    { title: 123 },
  ])("rejects invalid collection value %j", (patch) => {
    expect(() =>
      validateJobSpec({
        ...spec,
        collection: { ...spec.collection, ...patch },
      }),
    ).toThrow();
  });

  it.each([
    { retries: 101 },
    { concurrentFragments: 17 },
    { retries: 1.5 },
    { unknown: true },
  ])("rejects invalid per-job network value %j", (networkOptions) => {
    expect(() => validateJobSpec({ ...spec, networkOptions })).toThrow();
  });

  it("rejects unknown top-level fields", () => {
    expect(() => validateJobSpec({ ...spec, unexpected: true })).toThrow(
      "jobSpec.unexpected is not supported",
    );
  });
});
