import { describe, expect, it } from "vitest";
import {
  asBrowser,
  asPlaylistItems,
  validateJobSpec,
  validateNetworkOptions,
} from "./validation";

describe("validateJobSpec", () => {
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

  it("rejects relative output directories", () => {
    expect(() =>
      validateJobSpec({
        url: "https://example.com",
        outputDir: "downloads",
        extraArgs: [],
      }),
    ).toThrow("outputDir must be an absolute path");
  });
});

describe("validateNetworkOptions", () => {
  it("clamps by rejection instead of silently accepting invalid values", () => {
    expect(() =>
      validateNetworkOptions({
        rateLimit: "",
        retries: -1,
        concurrentFragments: 1,
        proxy: "",
      }),
    ).toThrow("retries must be between 0 and 100");
  });
});

describe("small validators", () => {
  it("validates playlist ranges", () => {
    expect(asPlaylistItems("1-2,4,8-10")).toBe("1-2,4,8-10");
    expect(() => asPlaylistItems("1; rm -rf")).toThrow(
      "playlistItems must look like",
    );
  });

  it("allowlists cookie browsers", () => {
    expect(asBrowser("firefox")).toBe("firefox");
    expect(asBrowser("")).toBeNull();
    expect(() => asBrowser("netscape")).toThrow("Unsupported browser");
  });
});
