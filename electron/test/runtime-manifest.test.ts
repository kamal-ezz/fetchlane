import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

interface RuntimeManifest {
  dependencies: {
    ytDlp: {
      version: string;
      url: string;
      sha256: string;
    };
    ffmpeg: {
      version: string;
      url: string;
      sha256: string;
    };
  };
}

describe("runtime manifest", () => {
  it("pins managed runtimes to immutable release assets with SHA-256 digests", () => {
    const manifest = JSON.parse(
      readFileSync(resolve(process.cwd(), "runtime-manifest.json"), "utf8"),
    ) as RuntimeManifest;
    const { ytDlp, ffmpeg } = manifest.dependencies;

    expect(ytDlp.version).toBe("2026.08.19");
    expect(ytDlp.url).toMatch(
      /^https:\/\/api\.github\.com\/repos\/yt-dlp\/yt-dlp\/releases\/assets\/\d+$/,
    );
    expect(ytDlp.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(ffmpeg.version).toBe("2026-09-02");
    expect(ffmpeg.url).toMatch(
      /^https:\/\/api\.github\.com\/repos\/BtbN\/FFmpeg-Builds\/releases\/assets\/\d+$/,
    );
    expect(ffmpeg.sha256).toMatch(/^[a-f0-9]{64}$/);
  });
});
