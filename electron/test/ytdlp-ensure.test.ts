import { beforeEach, describe, expect, it, vi } from "vitest";

const findExecutableOnPath = vi.fn();
const spawnAndCapture = vi.fn();

vi.mock("../core/process-utils", () => ({
  findExecutableOnPath: (...args: unknown[]) => findExecutableOnPath(...args),
  spawnAndCapture: (...args: unknown[]) => spawnAndCapture(...args),
}));

const { YtdlpBin } = await import("../services/ytdlp");

function versionResult(version: string) {
  return { stdout: `${version}\n`, stderr: "", exitCode: 0, error: null };
}

describe("YtdlpBin.ensure", () => {
  beforeEach(() => {
    findExecutableOnPath.mockReset();
    spawnAndCapture.mockReset();
  });

  it("resolves the binary once and reuses it", async () => {
    findExecutableOnPath.mockReturnValue("/usr/bin/yt-dlp");
    spawnAndCapture.mockResolvedValue(versionResult("2025.01.01"));
    const ytdlp = new YtdlpBin();

    const first = await ytdlp.ensure();
    const second = await ytdlp.ensure();

    expect(first).toEqual({
      path: "/usr/bin/yt-dlp",
      version: "2025.01.01",
      source: "system",
    });
    expect(second).toEqual(first);
    expect(findExecutableOnPath).toHaveBeenCalledTimes(1);
    expect(spawnAndCapture).toHaveBeenCalledTimes(1);
  });

  it("shares one lookup between concurrent callers", async () => {
    findExecutableOnPath.mockReturnValue("/usr/bin/yt-dlp");
    spawnAndCapture.mockResolvedValue(versionResult("2025.01.01"));
    const ytdlp = new YtdlpBin();

    await Promise.all([ytdlp.ensure(), ytdlp.ensure(), ytdlp.ensure()]);

    expect(spawnAndCapture).toHaveBeenCalledTimes(1);
  });

  it("retries after a failure so a repaired PATH is picked up", async () => {
    findExecutableOnPath.mockReturnValueOnce(null);
    const ytdlp = new YtdlpBin();

    await expect(ytdlp.ensure()).rejects.toThrow(/not found on PATH/);

    findExecutableOnPath.mockReturnValue("/usr/bin/yt-dlp");
    spawnAndCapture.mockResolvedValue(versionResult("2025.02.02"));

    await expect(ytdlp.ensure()).resolves.toMatchObject({
      path: "/usr/bin/yt-dlp",
      version: "2025.02.02",
    });
  });
});
