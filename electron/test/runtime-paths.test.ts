import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bundledRuntimePaths, runtimeInfo } from "../services/runtime-paths";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe("bundledRuntimePaths", () => {
  it("returns only complete executable runtime paths", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "fetchlane-runtimes-"));
    roots.push(root);
    const runtimeRoot = path.join(root, "runtimes");
    const ytDlp = executable(path.join(runtimeRoot, "yt-dlp"));
    const ffmpeg = executable(path.join(runtimeRoot, "ffmpeg/bin/ffmpeg"));

    expect(bundledRuntimePaths(root)).toEqual({
      ytDlp,
      ffmpegDirectory: path.dirname(ffmpeg),
      deno: null,
    });
  });

  it("reports versions from the packaged runtime manifest", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "fetchlane-runtimes-"));
    roots.push(root);
    const runtimeRoot = path.join(root, "runtimes");
    executable(path.join(runtimeRoot, "yt-dlp"));
    writeFileSync(
      path.join(runtimeRoot, "manifest.json"),
      JSON.stringify({
        platform: "linux-x64",
        dependencies: { ytDlp: { version: "2026.07.04" } },
      }),
    );

    expect(runtimeInfo(root).dependencies[0]).toEqual({
      id: "ytDlp",
      name: "yt-dlp + curl_cffi",
      version: "2026.07.04",
      source: "bundled",
    });
  });
});

function executable(file: string): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "fixture");
  chmodSync(file, 0o755);
  return file;
}
