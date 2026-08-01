import { describe, expect, it } from "vitest";
import {
  asBrowser,
  asPlaylistItems,
  asUrl,
  validateExtraArgs,
  validateJobSpec,
  validateNetworkOptions,
} from "../core/validation";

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

describe("asUrl", () => {
  it("allows only HTTP and HTTPS URLs at the IPC boundary", () => {
    expect(asUrl("https://example.com/video")).toBe("https://example.com/video");
    expect(() => asUrl("file:///etc/passwd")).toThrow(/http or https/i);
    expect(() => asUrl("javascript:alert(1)")).toThrow(/http or https/i);
  });
});

describe("validateExtraArgs", () => {
  it("allows normal format, postprocessing, network, and Unicode args", () => {
    const args = [
      "--format",
      "bestvideo[height<=1080]+bestaudio/best",
      "--merge-output-format=mp4",
      "--postprocessor-args",
      "ffmpeg:-movflags +faststart",
      "--retries=3",
      "--proxy",
      "https://proxy.example",
      "--no-playlist",
    ];

    expect(validateExtraArgs(args)).toEqual(args);
  });

  it.each([
    "--exec",
    "--exec=echo pwned",
    "--exec-before-download",
    "--exec-before-download=echo pwned",
    "--config-locations",
    "--config-locations=/tmp/yt-dlp.conf",
    "--plugin-dirs",
    "--plugin-dirs=/tmp/yt-dlp-plugins",
    "--use-postprocessor",
    "--use-postprocessor=ExecPP:when=after_move",
    "  --exec=echo pwned  ",
    "--ffmpeg-location",
    "--ffmpeg-location=/tmp/evil",
    "--downloader",
    "--downloader=/tmp/evil",
    "--external-downloader=/tmp/evil",
    "--downloader-args",
    "--downloader-args=aria2c:--on-download-complete=touch /tmp/pwned",
    "--external-downloader-args=aria2c:-x1",
    "--batch-file",
    "--batch-file=/etc/passwd",
    "-a",
  ])("rejects command, config, and plugin loading option %s", (arg) => {
    expect(() => validateExtraArgs([arg])).toThrow(
      "disallowed yt-dlp option",
    );
  });

  it.each([
    "--exe",
    "--exe=echo pwned",
    "--exec-before",
    "--config-l=/tmp/yt-dlp.conf",
    "--ffmpeg-loc=/tmp/evil",
    "--downl",
    "--batch",
  ])("rejects abbreviations of disallowed long options like %s", (arg) => {
    expect(() => validateExtraArgs([arg])).toThrow(
      "disallowed yt-dlp option",
    );
  });

  it("rejects output options so Fetchlane can control destinations", () => {
    expect(() => validateExtraArgs(["-o", "%(title)s.%(ext)s"])).toThrow(
      "disallowed yt-dlp option",
    );
  });

  it("still allows safe download options", () => {
    const args = [
      "--extract-audio",
      "--downloader-output-template=x",
    ];
    expect(validateExtraArgs(args)).toEqual(args);
  });

  it("rejects NUL bytes", () => {
    expect(() => validateExtraArgs(["--format\0best"])).toThrow(
      "cannot contain NUL bytes",
    );
  });

  it.each(["--format\nbest", "--proxy\tvalue", "--output\u007fvalue", "--output\u0085value"])(
    "rejects control characters in %j",
    (arg) => {
      expect(() => validateExtraArgs([arg])).toThrow("control characters");
    },
  );

  it("rejects empty and non-string arguments", () => {
    expect(() => validateExtraArgs(["  "])).toThrow("cannot be empty");
    expect(() => validateExtraArgs(["--format", 123])).toThrow("must be a string");
    expect(() => validateExtraArgs("--format")).toThrow("must be an array");
  });

  it("caps argument count, individual length, and aggregate length", () => {
    expect(() => validateExtraArgs(new Array(257).fill("--no-playlist"))).toThrow(
      "more than 256 arguments",
    );
    expect(() => validateExtraArgs(["x".repeat(8193)])).toThrow(
      "maximum length of 8192",
    );
    expect(() => validateExtraArgs(new Array(17).fill("x".repeat(8192)))).toThrow(
      "maximum total length of 131072",
    );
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

describe("structured job options", () => {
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

  it("validates and normalizes per-job network and collection metadata", () => {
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
    expect(validateJobSpec({ ...spec, networkOptions: null, collection: null })).toMatchObject({
      networkOptions: null,
      collection: null,
    });
    const legacy = validateJobSpec({
      url: spec.url,
      outputDir: spec.outputDir,
      extraArgs: [],
    });
    expect(legacy).not.toHaveProperty("networkOptions");
    expect(legacy).not.toHaveProperty("collection");
  });

  it("rejects invalid collection bounds and unsafe shapes", () => {
    expect(() => validateJobSpec({ ...spec, collection: { ...spec.collection, index: 0 } })).toThrow();
    expect(() => validateJobSpec({ ...spec, collection: { ...spec.collection, index: 5 } })).toThrow();
    expect(() => validateJobSpec({ ...spec, collection: { ...spec.collection, total: 100001 } })).toThrow();
    expect(() => validateJobSpec({ ...spec, collection: { ...spec.collection, sourceUrl: "" } })).toThrow();
    expect(() => validateJobSpec({ ...spec, collection: { ...spec.collection, title: 123 } })).toThrow();
  });

  it("rejects per-job network values outside global limits", () => {
    expect(() => validateJobSpec({ ...spec, networkOptions: { retries: 101 } })).toThrow();
    expect(() => validateJobSpec({ ...spec, networkOptions: { concurrentFragments: 17 } })).toThrow();
    expect(() => validateJobSpec({ ...spec, networkOptions: { retries: 1.5 } })).toThrow();
    expect(() => validateJobSpec({ ...spec, networkOptions: { unknown: true } })).toThrow();
  });
});
