import { beforeEach, describe, expect, it, vi } from "vitest";

const spawnAndCapture = vi.fn();

vi.mock("../core/process-utils", () => ({
  spawnAndCapture: (...args: unknown[]) => spawnAndCapture(...args),
}));

const { YtdlpBin } = await import("../services/ytdlp");
const tools = { dir: "/tools", ytDlp: "/tools/yt-dlp" };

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
    spawnAndCapture.mockReset();
  });

  it("resolves the binary once and reuses it", async () => {
    availableYtdlp("2025.01.01");
    const ytdlp = new YtdlpBin(tools);

    const first = await ytdlp.ensure();
    const second = await ytdlp.ensure();

    expect(first).toEqual({
      path: "/tools/yt-dlp",
      version: "2025.01.01",
    });
    expect(second).toEqual(first);
    expect(spawnAndCapture).toHaveBeenCalledTimes(2);
  });

  it("runs the managed yt-dlp with Fetchlane's own Node.js and managed FFmpeg", async () => {
    availableYtdlp("test");
    const ytdlp = new YtdlpBin(tools);
    expect((await ytdlp.ensure()).path).toBe("/tools/yt-dlp");
    expect(spawnAndCapture).toHaveBeenCalledWith(
      "/tools/yt-dlp",
      ["--version"],
      expect.objectContaining({
        env: expect.objectContaining({ ELECTRON_RUN_AS_NODE: "1" }),
      }),
    );
    expect(ytdlp.runtimeArgs()).toEqual([
      "--no-js-runtimes",
      "--js-runtimes",
      `node:${process.execPath}`,
      "--ffmpeg-location",
      "/tools",
    ]);
  });

  it("uses the sign-in cookies of the browser chosen in Settings", () => {
    let browser = "";
    const ytdlp = new YtdlpBin(
      tools,
      undefined,
      undefined,
      undefined,
      () => browser,
    );
    expect(ytdlp.runtimeArgs()).not.toContain("--cookies-from-browser");
    browser = "firefox";
    expect(ytdlp.runtimeArgs().slice(-2)).toEqual([
      "--cookies-from-browser",
      "firefox",
    ]);
  });

  it("shares one lookup between concurrent callers", async () => {
    availableYtdlp("2025.01.01");
    const ytdlp = new YtdlpBin(tools);

    await Promise.all([ytdlp.ensure(), ytdlp.ensure(), ytdlp.ensure()]);

    expect(spawnAndCapture).toHaveBeenCalledTimes(2);
  });

  it("retries after a failure so a repaired install is picked up", async () => {
    spawnAndCapture.mockResolvedValue({
      stdout: "",
      stderr: "",
      exitCode: null,
      error: Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }),
    });
    const ytdlp = new YtdlpBin(tools);

    await expect(ytdlp.ensure()).rejects.toThrow(/ENOENT/);

    availableYtdlp("2025.02.02");

    await expect(ytdlp.ensure()).resolves.toMatchObject({
      path: "/tools/yt-dlp",
      version: "2025.02.02",
    });
  });

  it("rejects yt-dlp installations without curl_cffi", async () => {
    spawnAndCapture.mockImplementation((_path: string, args: string[]) =>
      Promise.resolve(
        args.includes("--list-impersonate-targets")
          ? versionResult("Chrome  -  curl_cffi (unavailable)")
          : versionResult("2025.01.01"),
      ),
    );

    await expect(new YtdlpBin(tools).ensure()).rejects.toThrow(/curl_cffi/);
  });
});
