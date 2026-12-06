import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkYtdlpUpdate,
  compareVersions,
  expectedSha256,
  installTool,
  recoverToolInstall,
  toolArtifacts,
  toolPaths,
  type ToolPaths,
} from "../services/tools";
import { validateToolInstallation } from "../services/runtime-info";
import { makeZip } from "./zip-fixture";

const sha256 = (data: Buffer | string) =>
  createHash("sha256").update(data).digest("hex");

let root: string;
let tools: ToolPaths;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "fetchlane-install-"));
  tools = toolPaths(path.join(root, "tools"), "linux", "x64");
});
afterEach(() => rm(root, { recursive: true, force: true }));

// Serves fixed bodies by URL, optionally reporting a redirected final URL.
function fakeFetch(
  routes: Record<string, { body: Buffer | string; finalUrl?: string }>,
) {
  return vi.fn(async (input: string | URL | Request) => {
    const route = routes[String(input)];
    if (!route) return new Response("missing", { status: 404 });
    const response = new Response(route.body, {
      headers: { "content-length": String(Buffer.from(route.body).length) },
    });
    Object.defineProperty(response, "url", {
      value: route.finalUrl ?? String(input),
    });
    return response;
  }) as unknown as typeof fetch;
}

const YTDLP = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/";

describe("installTool", () => {
  const binary = "#!/bin/sh\necho yt-dlp\n";
  const ytdlpZip = makeZip([
    { name: "yt-dlp_linux", data: binary, mode: 0o100755 },
    { name: "_internal/" },
    { name: "_internal/python.so", data: "library" },
  ]);
  const ytdlpRoutes = (body: Buffer, sum = sha256(body)) =>
    fakeFetch({
      [`${YTDLP}yt-dlp_linux.zip`]: { body },
      [`${YTDLP}SHA2-256SUMS`]: {
        body: `${"0".repeat(64)}  yt-dlp_win.zip\n${sum}  yt-dlp_linux.zip\n`,
      },
    });

  it("installs a verified yt-dlp folder and reports progress", async () => {
    const onProgress = vi.fn();
    await installTool("ytDlp", tools, {
      platform: "linux",
      arch: "x64",
      onProgress,
      fetch: ytdlpRoutes(ytdlpZip),
    });
    expect(tools.ytDlp).toBe(path.join(tools.dir, "yt-dlp", "yt-dlp_linux"));
    expect(await readFile(tools.ytDlp, "utf8")).toBe(binary);
    expect((await stat(tools.ytDlp)).mode & 0o111).not.toBe(0);
    expect(
      await readFile(
        path.join(tools.dir, "yt-dlp/_internal/python.so"),
        "utf8",
      ),
    ).toBe("library");
    expect(onProgress).toHaveBeenLastCalledWith({
      receivedBytes: ytdlpZip.length,
      totalBytes: ytdlpZip.length,
    });
    expect(await readdir(tools.dir)).toEqual(["yt-dlp"]);
  });

  it("replaces an older yt-dlp, including a single-file one", async () => {
    await mkdir(tools.dir, { recursive: true });
    await writeFile(path.join(tools.dir, "yt-dlp"), "old single-file build");
    const options = {
      platform: "linux" as const,
      arch: "x64",
      fetch: ytdlpRoutes(ytdlpZip),
    };
    await installTool("ytDlp", tools, options);
    await writeFile(path.join(tools.dir, "yt-dlp", "stale"), "left over");
    await installTool("ytDlp", tools, options);
    expect((await readdir(path.dirname(tools.ytDlp))).sort()).toEqual([
      "_internal",
      "yt-dlp_linux",
    ]);
  });

  it("keeps the current tool when a download does not match its checksum", async () => {
    await mkdir(path.dirname(tools.ytDlp), { recursive: true });
    await writeFile(tools.ytDlp, "working copy");
    await expect(
      installTool("ytDlp", tools, {
        platform: "linux",
        arch: "x64",
        fetch: ytdlpRoutes(Buffer.from("tampered"), sha256(ytdlpZip)),
      }),
    ).rejects.toThrow(/did not match its published checksum/);
    expect(await readFile(tools.ytDlp, "utf8")).toBe("working copy");
    expect(await readdir(tools.dir)).toEqual(["yt-dlp"]);
  });

  it("keeps the current tool when a checksum-valid replacement fails its health check", async () => {
    await mkdir(path.dirname(tools.ytDlp), { recursive: true });
    await writeFile(tools.ytDlp, "working copy");
    const broken = makeZip([
      { name: "yt-dlp_linux", data: "#!/bin/sh\nexit 1\n" },
    ]);
    await expect(
      installTool("ytDlp", tools, {
        platform: "linux",
        arch: "x64",
        fetch: ytdlpRoutes(broken),
        validate: (paths) => validateToolInstallation("ytDlp", paths),
      }),
    ).rejects.toThrow(/downloaded yt-dlp failed its health check/);
    expect(await readFile(tools.ytDlp, "utf8")).toBe("working copy");
    expect(await readdir(tools.dir)).toEqual(["yt-dlp"]);
  });

  it("recovers the previous FFmpeg pair after an interrupted replacement", async () => {
    const work = path.join(tools.dir, ".install-ffmpeg");
    const candidate = path.join(work, "candidate");
    const previous = path.join(work, "previous");
    await mkdir(candidate, { recursive: true });
    await mkdir(previous);
    // ffprobe has already been swapped. FFmpeg's original is still in place.
    await writeFile(tools.ffprobe, "new ffprobe");
    await writeFile(path.join(previous, "ffprobe"), "old ffprobe");
    await writeFile(tools.ffmpeg, "old ffmpeg");
    await writeFile(path.join(candidate, "ffmpeg"), "new ffmpeg");

    await recoverToolInstall("ffmpeg", tools);
    expect(await readFile(tools.ffprobe, "utf8")).toBe("old ffprobe");
    expect(await readFile(tools.ffmpeg, "utf8")).toBe("old ffmpeg");
    expect((await readdir(tools.dir)).sort()).toEqual(["ffmpeg", "ffprobe"]);
  });

  it("asks for xz before downloading FFmpeg on Linux", async () => {
    const fetch = fakeFetch({});
    await expect(
      installTool("ffmpeg", tools, {
        platform: "linux",
        arch: "x64",
        fetch,
        hasCommand: async (command) => command === "tar",
      }),
    ).rejects.toThrow(
      'FFmpeg needs xz to unpack. Install it with your package manager (for example "sudo dnf install xz", or "sudo apt install xz-utils"), then try again.',
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("unpacks FFmpeg from a zip on Windows", async () => {
    const name = "ffmpeg-master-latest-win64-gpl";
    const body = makeZip(
      ["ffmpeg", "ffprobe", "ffplay"].map((tool) => ({
        name: `${name}/bin/${tool}.exe`,
        data: tool,
      })),
    );
    const winTools = toolPaths(tools.dir, "win32", "x64");
    const builds =
      "https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/";
    await installTool("ffmpeg", winTools, {
      platform: "win32",
      arch: "x64",
      fetch: fakeFetch({
        [`${builds}${name}.zip`]: { body },
        [`${builds}checksums.sha256`]: { body: `${sha256(body)}  ${name}.zip` },
      }),
    });
    expect(await readFile(winTools.ffprobe, "utf8")).toBe("ffprobe");
    expect((await readdir(tools.dir)).sort()).toEqual([
      "ffmpeg.exe",
      "ffprobe.exe",
    ]);
  });

  it.skipIf(process.platform === "win32")(
    "unpacks ffmpeg and ffprobe from an FFmpeg build archive",
    async () => {
      const name = "ffmpeg-master-latest-linux64-gpl";
      const source = path.join(root, "source");
      await mkdir(path.join(source, name, "bin"), { recursive: true });
      for (const tool of ["ffmpeg", "ffprobe", "ffplay"])
        await writeFile(path.join(source, name, "bin", tool), tool);
      const archive = path.join(root, "ffmpeg.tar.gz");
      execFileSync("tar", ["-czf", archive, "-C", source, name]);
      const body = await readFile(archive);
      const builds =
        "https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/";
      await installTool("ffmpeg", tools, {
        platform: "linux",
        arch: "x64",
        hasCommand: async () => true,
        fetch: fakeFetch({
          [`${builds}${name}.tar.xz`]: { body },
          [`${builds}checksums.sha256`]: {
            body: `${sha256(body)}  ${name}.tar.xz\n`,
          },
        }),
      });
      expect(await readFile(tools.ffmpeg, "utf8")).toBe("ffmpeg");
      expect(await readFile(tools.ffprobe, "utf8")).toBe("ffprobe");
      expect((await readdir(tools.dir)).sort()).toEqual(["ffmpeg", "ffprobe"]);
    },
  );
});

describe("download sources", () => {
  it("picks each platform's yt-dlp build", () => {
    const asset = (platform: NodeJS.Platform, arch: string) =>
      path.basename(toolArtifacts("ytDlp", tools, platform, arch)[0]!.url);
    expect(asset("linux", "arm64")).toBe("yt-dlp_linux_aarch64.zip");
    expect(asset("darwin", "arm64")).toBe("yt-dlp_macos.zip");
    expect(asset("win32", "x64")).toBe("yt-dlp_win.zip");
    expect(toolPaths("/t", "win32", "arm64").ytDlp).toBe(
      path.join("/t", "yt-dlp", "yt-dlp_arm64.exe"),
    );
  });

  it("reads macOS FFmpeg checksums next to the redirected download", () => {
    const [ffprobe, ffmpeg] = toolArtifacts("ffmpeg", tools, "darwin", "arm64");
    expect(ffprobe!.url).toBe(
      "https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffprobe.zip",
    );
    expect(ffmpeg!.checksums("https://cdn.example/9.1/ffmpeg.zip")).toBe(
      "https://cdn.example/9.1/ffmpeg.zip.sha256",
    );
  });

  it("refuses platforms without a published build", () => {
    expect(() => toolArtifacts("ffmpeg", tools, "freebsd", "x64")).toThrow(
      /cannot install FFmpeg/,
    );
  });

  it("parses both checksum file formats", () => {
    const hash = "a".repeat(64);
    expect(expectedSha256(`${hash}  ffmpeg.zip`, "ffmpeg.zip")).toBe(hash);
    expect(expectedSha256(`${hash} *yt-dlp.exe\n`, "yt-dlp.exe")).toBe(hash);
    expect(expectedSha256(`${hash}  other`, "yt-dlp.exe")).toBeNull();
  });
});

describe("yt-dlp updates", () => {
  it("compares date versions numerically across PyPI and yt-dlp formatting", () => {
    expect(compareVersions("2026.2.3", "2026.02.03")).toBe(0);
    expect(compareVersions("2026.10.1", "2026.9.30")).toBeGreaterThan(0);
    expect(compareVersions("2026.2.1", "2026.10.1")).toBeLessThan(0);
  });

  it("reports a newer release", async () => {
    const fetch = fakeFetch({
      "https://pypi.org/pypi/yt-dlp/json": {
        body: JSON.stringify({ info: { version: "2026.12.1" } }),
      },
    });
    await expect(checkYtdlpUpdate("2026.11.23", fetch)).resolves.toEqual({
      installedVersion: "2026.11.23",
      latestVersion: "2026.12.1",
      available: true,
    });
  });
});
