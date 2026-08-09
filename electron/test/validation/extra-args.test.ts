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
    "--netrc",
    "--netrc-cmd=touch /tmp/pwned",
    "--netrc-location=/tmp/netrc",
    "--cookies=/tmp/cookies.txt",
    "--cookies-from-browser=chrome",
    "--load-info-json=/tmp/info.json",
    "--cache-dir=/tmp/cache",
    "--rm-cache-dir",
    "--postprocessor-args=ffmpeg:-movflags +fast",
    "--proxy=",
    "--geo-verification-proxy=http://proxy.example",
    "--enable-file-urls",
    "--print-to-file=title:/tmp/title.txt",
    "--batch-file",
    "--batch-file=/etc/passwd",
    "-a",
    "-a/tmp/urls.txt",
    "-o/tmp/output",
    "-P/tmp/downloads",
  ])("rejects process and file-control option %s", (argument) => {
    expect(() => validateExtraArgs([argument])).toThrow(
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
    "--netrc-c",
    "--cook",
    "--postprocessor-a",
    "--prox",
    "--batch",
  ])("rejects abbreviated blocked option %s", (argument) => {
    expect(() => validateExtraArgs([argument])).toThrow(
      "disallowed yt-dlp option",
    );
  });

  it("allows safe options with similar names", () => {
    const args = ["--extract-audio", "--downloader-output-template=x"];
    expect(validateExtraArgs(args)).toEqual(args);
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
