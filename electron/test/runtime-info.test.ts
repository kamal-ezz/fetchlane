import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  ffmpeg: vi.fn(),
  deno: vi.fn(),
  lookup: vi.fn(),
}));
vi.mock("../core/process-utils", () => ({
  spawnAndCapture: mocks.capture,
  findExecutableOnPath: mocks.lookup,
}));
vi.mock("../core/dependencies", () => ({
  checkFfmpegDependency: mocks.ffmpeg,
}));
vi.mock("../core/js-runtime", () => ({ findDeno: mocks.deno }));
import { checkRuntime } from "../services/runtime-info";
import type { YtdlpBin } from "../services/ytdlp";

describe("dependency setup", () => {
  beforeEach(() => {
    mocks.lookup.mockReturnValue(null);
    mocks.deno.mockReturnValue(null);
    mocks.ffmpeg.mockResolvedValue({
      status: "missing",
      path: null,
      message: "Missing FFmpeg",
      installationGuidance: "Install FFmpeg",
    });
    mocks.capture.mockResolvedValue({
      exitCode: 0,
      error: null,
      stdout: "deno 2\n",
    });
  });
  it("reports missing dependencies and persistence problems without quitting", async () => {
    const ytdlp = {
      reset: vi.fn(),
      ensure: vi.fn().mockRejectedValue(new Error("Missing yt-dlp")),
    };
    const info = await checkRuntime(
      ytdlp as unknown as YtdlpBin,
      {},
      "Database unavailable",
    );
    expect(info.ready).toBe(false);
    expect(info.dependencies.map((item) => item.status)).toEqual([
      "error",
      "error",
      "error",
    ]);
    expect(info.persistenceError).toBe("Database unavailable");
    expect(ytdlp.reset).toHaveBeenCalledOnce();
  });
  it("rechecks repaired tools and uses custom FFmpeg and Deno paths", async () => {
    mocks.ffmpeg.mockResolvedValue({
      status: "ready",
      path: "/custom/ffmpeg",
      message: "Ready",
    });
    const ytdlp = {
      reset: vi.fn(),
      ensure: vi
        .fn()
        .mockResolvedValue({ path: "/custom/yt-dlp", version: "test" }),
    };
    const info = await checkRuntime(
      ytdlp as unknown as YtdlpBin,
      { deno: "/custom/deno", ffmpeg: "/custom/ffmpeg" },
      null,
    );
    expect(info.ready).toBe(true);
    expect(mocks.ffmpeg.mock.calls[0][0].resolvePath()).toBe("/custom/ffmpeg");
    expect(mocks.capture).toHaveBeenCalledWith(
      "/custom/deno",
      ["--version"],
      expect.objectContaining({ timeoutMs: 5000 }),
    );
  });
});
