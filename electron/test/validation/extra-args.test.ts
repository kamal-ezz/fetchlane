import { describe, expect, it } from "vitest";
import { validateExtraArgs } from "../../core/validation/extra-args";

describe("extra argument validation", () => {
  it("allows supported download options and Unicode values", () => {
    const args = [
      "--format",
      "bestvideo[height<=1080]+bestaudio/best",
      "--merge-output-format=mp4",
      "--retries=3",
      "--no-playlist",
      "--match-filters",
      "title ~= 'Ünïcödé'",
    ];
    expect(validateExtraArgs(args)).toEqual(args);
  });

  it("allows the options Fetchlane's download options generate", () => {
    const args = [
      "-x",
      "--audio-format",
      "mp3",
      "--audio-quality",
      "0",
      "--write-auto-subs",
      "--sub-langs",
      "en,fr",
      "--embed-subs",
      "--embed-metadata",
      "--embed-thumbnail",
      "--embed-chapters",
      "--write-thumbnail",
      "--write-info-json",
      "--split-chapters",
      "--recode-video",
      "mp4",
      "--merge-output-format",
      "webm",
    ];
    expect(validateExtraArgs(args)).toEqual(args);
  });

  it("reads a value that looks like an option as that option's value", () => {
    const args = ["--format", "--exec", "--no-playlist"];
    expect(validateExtraArgs(args)).toEqual(args);
  });

  it.each([
    ["--alias", "pwn", "--exec {0}", "--pwn", "touch /tmp/pwned"],
    ["--ppa", "ffmpeg:-i /etc/passwd"],
    ["-xo", "/tmp/anywhere"],
    ["-x", "-o/tmp/output"],
    ["--exec", "echo pwned"],
    ["--exec=echo pwned"],
    ["  --exec=echo pwned  "],
    ["--exe=echo pwned"],
    ["--exec-before-download", "echo pwned"],
    ["--config-locations", "/tmp/yt-dlp.conf"],
    ["--plugin-dirs", "/tmp/yt-dlp-plugins"],
    ["--use-postprocessor", "ExecPP:when=after_move"],
    ["--ffmpeg-location", "/tmp/evil"],
    ["--downloader", "/tmp/evil"],
    ["--downloader-args", "aria2c:--on-download-complete=touch /tmp/pwned"],
    ["--netrc-cmd", "touch /tmp/pwned"],
    ["--cookies", "/tmp/cookies.txt"],
    ["--cookies-from-browser", "chrome"],
    ["--load-info-json", "/tmp/info.json"],
    ["--cache-dir", "/tmp/cache"],
    ["--postprocessor-args", "ffmpeg:-movflags +fast"],
    ["--proxy", "http://proxy.example"],
    ["--geo-verification-proxy", "http://proxy.example"],
    ["--enable-file-urls"],
    ["--print-to-file", "title", "/tmp/title.txt"],
    ["--batch-file", "/etc/passwd"],
    ["-a/tmp/urls.txt"],
    ["-P/tmp/downloads"],
    ["--compat-options", "all"],
    ["--remote-components", "ejs:github"],
    ["--parse-metadata", ":(?P<url>http://127.0.0.1/)"],
    ["--sponsorblock-api", "http://127.0.0.1"],
    ["--", "--exec"],
  ])("rejects unsupported options in %j", (...args) => {
    expect(() => validateExtraArgs(args)).toThrow("unsupported yt-dlp option");
  });

  it("rejects bare arguments, which yt-dlp would download as extra URLs", () => {
    expect(() =>
      validateExtraArgs(["--no-playlist", "http://127.0.0.1/"]),
    ).toThrow("not a yt-dlp option");
  });

  it("rejects an option missing its value instead of letting it take the URL", () => {
    expect(() => validateExtraArgs(["--no-playlist", "--format"])).toThrow(
      "--format requires a value",
    );
  });

  it("rejects a value attached to a flag", () => {
    expect(() => validateExtraArgs(["--embed-subs=yes"])).toThrow(
      "--embed-subs does not take a value",
    );
  });

  it.each([
    "--format\0best",
    "--format\nbest",
    "--proxy\tvalue",
    "--output\u007fvalue",
    "--output\u0085value",
  ])("rejects control characters in %j", (argument) => {
    expect(() => validateExtraArgs([argument])).toThrow(/control|NUL/i);
  });

  it("rejects empty and non-string arguments", () => {
    expect(() => validateExtraArgs(["  "])).toThrow("cannot be empty");
    expect(() => validateExtraArgs(["--format", 123])).toThrow(
      "must be a string",
    );
    expect(() => validateExtraArgs("--format")).toThrow("must be an array");
  });

  it("caps count, individual length, and aggregate length", () => {
    expect(() =>
      validateExtraArgs(new Array(257).fill("--no-playlist")),
    ).toThrow("more than 256 arguments");
    expect(() => validateExtraArgs(["x".repeat(8193)])).toThrow(
      "maximum length of 8192",
    );
    expect(() =>
      validateExtraArgs(new Array(17).fill("x".repeat(8192))),
    ).toThrow("maximum total length of 131072");
  });
});
