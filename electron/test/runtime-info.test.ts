import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const capture = vi.hoisted(() => vi.fn());
vi.mock("../core/process-utils", () => ({ spawnAndCapture: capture }));

import { checkTools } from "../services/runtime-info";
import { toolPaths, type ToolPaths } from "../services/tools";
import type { YtdlpBin } from "../services/ytdlp";

let tools: ToolPaths;
const ytdlp = (ensure: () => Promise<unknown>) =>
  ({ reset: vi.fn(), ensure }) as unknown as YtdlpBin;
const working = ytdlp(async () => ({ path: "yt-dlp", version: "2026.1.1" }));

async function install(...files: Array<keyof ToolPaths>) {
  for (const file of files) {
    await mkdir(path.dirname(tools[file]), { recursive: true });
    await writeFile(tools[file], "");
  }
}

beforeEach(async () => {
  tools = toolPaths(await mkdtemp(path.join(tmpdir(), "fetchlane-tools-")));
  capture.mockResolvedValue({
    exitCode: 0,
    error: null,
    timedOut: false,
    stdout: "ffmpeg version 8.0 Copyright (c) FFmpeg developers\n",
  });
});

afterEach(() => rm(tools.dir, { recursive: true, force: true }));

describe("managed tool checks", () => {
  it("reports tools that are not installed yet as missing", async () => {
    await install("ffmpeg");
    const ensure = vi.fn();
    const [yt, ffmpeg] = await checkTools(ytdlp(ensure), tools);
    expect(yt).toMatchObject({ id: "ytDlp", status: "missing" });
    // FFmpeg without ffprobe cannot merge or inspect media.
    expect(ffmpeg).toMatchObject({ id: "ffmpeg", status: "missing" });
    expect(ensure).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });

  it("reads versions from installed tools", async () => {
    await install("ytDlp", "ffmpeg", "ffprobe");
    expect(await checkTools(working, tools)).toEqual([
      {
        id: "ytDlp",
        name: "yt-dlp",
        status: "ready",
        message: "2026.1.1",
        version: "2026.1.1",
      },
      {
        id: "ffmpeg",
        name: "FFmpeg",
        status: "ready",
        message: "ffmpeg version 8.0 Copyright (c) FFmpeg developers",
        version: "8.0",
      },
    ]);
    expect(capture).toHaveBeenCalledWith(
      tools.ffmpeg,
      ["-version"],
      expect.anything(),
    );
  });

  it("asks for a repair when an installed tool fails its health check", async () => {
    await install("ytDlp", "ffmpeg", "ffprobe");
    capture.mockResolvedValue({
      exitCode: 1,
      error: null,
      timedOut: false,
      stdout: "",
      stderr: "libavcodec.so.61: cannot open shared object file\n",
    });
    const broken = ytdlp(async () => {
      throw new Error("yt-dlp does not have curl_cffi");
    });
    const [yt, ffmpeg] = await checkTools(broken, tools);
    // A plain message for the banner, and the raw error under Details.
    expect(yt).toMatchObject({
      status: "error",
      message: "yt-dlp could not start.",
      details: "yt-dlp does not have curl_cffi",
    });
    expect(ffmpeg).toMatchObject({
      status: "error",
      message: "FFmpeg could not run.",
      details: "libavcodec.so.61: cannot open shared object file",
    });
  });

  it("reports an FFmpeg check that times out", async () => {
    await install("ffmpeg", "ffprobe");
    capture.mockResolvedValue({
      exitCode: null,
      error: null,
      timedOut: true,
      stdout: "",
    });
    const [, ffmpeg] = await checkTools(working, tools);
    expect(ffmpeg.message).toMatch(/timed out/);
  });
});
