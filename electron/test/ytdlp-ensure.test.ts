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

const targetsResult = versionResult("Chrome  -  curl_cffi");

function availableYtdlp(version: string) {
  spawnAndCapture.mockImplementation((_path: string, args: string[]) =>
    args.includes("--list-impersonate-targets")
      ? Promise.resolve(targetsResult)
      : Promise.resolve(versionResult(version)),
  );
}

describe("YtdlpBin.ensure", () => {
  beforeEach(() => {
    findExecutableOnPath.mockReset();
    spawnAndCapture.mockReset();
  });

  it("resolves the binary once and reuses it", async () => {
    findExecutableOnPath.mockReturnValue("/usr/bin/yt-dlp");
    availableYtdlp("2025.01.01");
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
    expect(spawnAndCapture).toHaveBeenCalledTimes(2);
  });

  it("rechecks a chosen executable and passes custom runtime and FFmpeg paths", async () => {
    availableYtdlp("test");
    let executable = "/chosen/yt-dlp";
    const ytdlp = new YtdlpBin(
      undefined,
      undefined,
      () => "/chosen/deno",
      () => ({ ytDlp: executable, ffmpeg: "/chosen/ffmpeg" }),
    );
    expect((await ytdlp.ensure()).path).toBe(executable);
    executable = "/new/yt-dlp";
    ytdlp.reset();
    expect((await ytdlp.ensure()).path).toBe(executable);
    expect(ytdlp.runtimeArgs()).toEqual([
      "--js-runtimes",
      "deno:/chosen/deno",
      "--ffmpeg-location",
      "/chosen/ffmpeg",
    ]);
  });

  it("shares one lookup between concurrent callers", async () => {
    findExecutableOnPath.mockReturnValue("/usr/bin/yt-dlp");
    availableYtdlp("2025.01.01");
    const ytdlp = new YtdlpBin();

    await Promise.all([ytdlp.ensure(), ytdlp.ensure(), ytdlp.ensure()]);

    expect(spawnAndCapture).toHaveBeenCalledTimes(2);
  });

  it("retries after a failure so a repaired PATH is picked up", async () => {
    findExecutableOnPath.mockReturnValueOnce(null);
    const ytdlp = new YtdlpBin();

    await expect(ytdlp.ensure()).rejects.toThrow(/not found on PATH/);

    findExecutableOnPath.mockReturnValue("/usr/bin/yt-dlp");
    availableYtdlp("2025.02.02");

    await expect(ytdlp.ensure()).resolves.toMatchObject({
      path: "/usr/bin/yt-dlp",
      version: "2025.02.02",
    });
  });

  it("rejects yt-dlp installations without curl_cffi", async () => {
    findExecutableOnPath.mockReturnValue("/usr/bin/yt-dlp");
    spawnAndCapture.mockImplementation((_path: string, args: string[]) =>
      Promise.resolve(
        args.includes("--list-impersonate-targets")
          ? versionResult("Chrome  -  curl_cffi (unavailable)")
          : versionResult("2025.01.01"),
      ),
    );

    await expect(new YtdlpBin().ensure()).rejects.toThrow(/curl_cffi/);
  });
});
