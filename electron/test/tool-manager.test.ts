import { beforeEach, describe, expect, it, vi } from "vitest";
import * as runtimeInfo from "../services/runtime-info";
import type { RuntimeDependencyInfo } from "../services/runtime-info";
import { ToolManager } from "../services/tool-manager";
import {
  toolPaths,
  type ToolId,
  type YtdlpUpdateInfo,
} from "../services/tools";
import type { YtdlpBin } from "../services/ytdlp";

const DAY = 24 * 60 * 60 * 1000;

// Installed tool versions; null means not installed.
let installed: Record<ToolId, string | null>;
let downloads: {
  hasRunningDownloads: ReturnType<typeof vi.fn>;
  setReady: ReturnType<typeof vi.fn>;
};
let lastCheck: number | null;
let now: number;

function dependency(id: ToolId): RuntimeDependencyInfo {
  const version = installed[id];
  return {
    id,
    name: id === "ytDlp" ? "yt-dlp" : "FFmpeg",
    status: version ? "ready" : "missing",
    message: version ?? "not installed",
    version,
  };
}

function setup(
  overrides: Partial<ConstructorParameters<typeof ToolManager>[0]> = {},
) {
  const options = {
    paths: toolPaths("/tools"),
    ytdlp: { isProbing: false } as YtdlpBin,
    downloads: () => downloads,
    publish: vi.fn(),
    persistenceError: () => null,
    notify: vi.fn(),
    lastUpdateCheck: {
      get: () => lastCheck,
      set: (at: number) => {
        lastCheck = at;
      },
    },
    check: vi.fn(async () => [dependency("ytDlp"), dependency("ffmpeg")]),
    install: vi.fn(async (id: ToolId) => {
      installed[id] = id === "ytDlp" ? "2026.12.1" : "8.0";
    }),
    checkUpdate: vi.fn(async (version: string | null) => ({
      installedVersion: version,
      latestVersion: "2026.12.1",
      available: version !== "2026.12.1",
    })),
    now: () => now,
    ...overrides,
  };
  return { tools: new ToolManager(options), options };
}

beforeEach(() => {
  installed = { ytDlp: "2026.11.23", ffmpeg: "8.0" };
  downloads = { hasRunningDownloads: vi.fn(() => false), setReady: vi.fn() };
  lastCheck = null;
  now = 10 * DAY;
});

describe("tool setup", () => {
  it("installs missing tools at startup and then releases downloads", async () => {
    installed = { ytDlp: null, ffmpeg: null };
    lastCheck = now;
    const { tools, options } = setup();
    await tools.start();
    tools.stop();
    expect(options.install.mock.calls.map(([id]) => id)).toEqual([
      "ytDlp",
      "ffmpeg",
    ]);
    expect(tools.info().ready).toBe(true);
    expect(downloads.setReady).toHaveBeenLastCalledWith(true);
    const published = options.publish.mock.calls.map(([info]) => info.setup);
    expect(published).toContainEqual(
      expect.objectContaining({ installing: "ffmpeg", updating: false }),
    );
  });

  it("reports a failed first-run setup instead of throwing", async () => {
    installed = { ytDlp: null, ffmpeg: "8.0" };
    lastCheck = now;
    const { tools } = setup({
      install: vi.fn(async () => {
        throw new Error("FFmpeg needs xz to unpack.");
      }),
    });
    await tools.start();
    tools.stop();
    expect(tools.info()).toMatchObject({
      ready: false,
      setup: { installing: null, error: "FFmpeg needs xz to unpack." },
    });
  });

  it("holds a probe submitted during the startup check until missing tools are installed", async () => {
    installed = { ytDlp: null, ffmpeg: "8.0" };
    lastCheck = now;
    const initialCheck = Promise.withResolvers<RuntimeDependencyInfo[]>();
    const installation = Promise.withResolvers<void>();
    const { tools, options } = setup({
      check: vi
        .fn()
        .mockReturnValueOnce(initialCheck.promise)
        .mockImplementation(async () => [
          dependency("ytDlp"),
          dependency("ffmpeg"),
        ]),
      install: vi.fn(async () => {
        await installation.promise;
        installed.ytDlp = "2026.12.1";
      }),
    });
    const start = tools.start();
    const probe = vi.fn(async () => installed.ytDlp);
    const result = tools.withTools(probe);
    await Promise.resolve();
    expect(probe).not.toHaveBeenCalled();

    initialCheck.resolve([dependency("ytDlp"), dependency("ffmpeg")]);
    await vi.waitFor(() => expect(options.install).toHaveBeenCalledOnce());
    expect(probe).not.toHaveBeenCalled();
    installation.resolve();
    await expect(result).resolves.toBe("2026.12.1");
    await start;
    tools.stop();
  });

  it("lets video checks wait for a tool install to finish", async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const { tools } = setup({ install: vi.fn(() => gate) });
    await tools.refresh();
    const update = tools.update();
    const probe = vi.fn(async () => "probed");
    const result = tools.withTools(probe);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(probe).not.toHaveBeenCalled();
    finish();
    await expect(result).resolves.toBe("probed");
    await update;
  });

  it("refuses to replace tools during a video check", async () => {
    const { tools } = setup();
    await tools.refresh();
    let release!: () => void;
    const probe = tools.withTools(
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    await expect(tools.update()).rejects.toThrow(/video checks/);
    release();
    await probe;
  });
});

describe("automatic yt-dlp updates", () => {
  it("installs a new yt-dlp once a day and tells the user", async () => {
    const { tools, options } = setup();
    await tools.refresh();
    await tools.autoUpdate();
    expect(options.install).toHaveBeenCalledWith(
      "ytDlp",
      expect.anything(),
      expect.anything(),
    );
    expect(tools.info().setup).toMatchObject({
      updatedTo: "2026.12.1",
      updating: false,
      error: null,
    });
    expect(options.notify).toHaveBeenCalledWith(
      "yt-dlp updated",
      "Fetchlane updated yt-dlp to 2026.12.1.",
    );
    expect(lastCheck).toBe(now);

    now += DAY / 2;
    await tools.autoUpdate();
    expect(options.checkUpdate).toHaveBeenCalledOnce();
  });

  it("waits until nothing is downloading", async () => {
    const { tools, options } = setup();
    await tools.refresh();
    downloads.hasRunningDownloads.mockReturnValue(true);
    await tools.autoUpdate();
    expect(options.checkUpdate).not.toHaveBeenCalled();
    expect(lastCheck).toBeNull();

    downloads.hasRunningDownloads.mockReturnValue(false);
    await tools.autoUpdate();
    expect(options.install).toHaveBeenCalledOnce();
  });

  it("installs a pending update on the next idle tick if a download starts during the check", async () => {
    const check = Promise.withResolvers<YtdlpUpdateInfo>();
    const { tools, options } = setup({
      checkUpdate: vi.fn(() => check.promise),
    });
    await tools.refresh();
    const updating = tools.autoUpdate();
    downloads.hasRunningDownloads.mockReturnValue(true);
    check.resolve({
      installedVersion: "2026.11.23",
      latestVersion: "2026.12.1",
      available: true,
    });
    await updating;
    expect(options.install).not.toHaveBeenCalled();
    expect(lastCheck).toBeNull();

    now += 30 * 60 * 1000;
    downloads.hasRunningDownloads.mockReturnValue(false);
    await tools.autoUpdate();
    expect(options.checkUpdate).toHaveBeenCalledOnce();
    expect(options.install).toHaveBeenCalledOnce();
    expect(lastCheck).toBe(now);
  });

  it("retries a failed update check on a later idle tick", async () => {
    const { tools, options } = setup();
    options.checkUpdate.mockRejectedValueOnce(new Error("Offline"));
    await tools.refresh();

    await tools.autoUpdate();
    expect(lastCheck).toBeNull();
    expect(options.install).not.toHaveBeenCalled();

    now += 30 * 60 * 1000;
    await tools.autoUpdate();
    expect(options.checkUpdate).toHaveBeenCalledTimes(2);
    expect(options.install).toHaveBeenCalledOnce();
    expect(lastCheck).toBe(now);
  });

  it("keeps the working yt-dlp quietly when an update fails", async () => {
    const { tools, options } = setup({
      install: vi.fn(async () => {
        throw new Error("Download failed (HTTP 503).");
      }),
    });
    await tools.refresh();
    await tools.autoUpdate();
    expect(tools.info()).toMatchObject({
      ready: true,
      setup: { installing: null, error: null, updatedTo: null },
    });
    expect(downloads.setReady).toHaveBeenLastCalledWith(true);
    expect(options.notify).not.toHaveBeenCalled();
  });

  it("retries a failed installation on the next idle tick without checking again", async () => {
    const { tools, options } = setup();
    options.install.mockRejectedValueOnce(
      new Error("Download failed (HTTP 503)."),
    );
    await tools.refresh();
    await tools.autoUpdate();
    expect(lastCheck).toBeNull();

    now += 30 * 60 * 1000;
    await tools.autoUpdate();
    expect(options.checkUpdate).toHaveBeenCalledOnce();
    expect(options.install).toHaveBeenCalledTimes(2);
    expect(lastCheck).toBe(now);
    expect(tools.info().setup.updatedTo).toBe("2026.12.1");
  });

  it("rejects a healthy but older build before the installer commits it", async () => {
    const original = installed.ytDlp;
    const candidate = "2026.11.17";
    const validate = vi
      .spyOn(runtimeInfo, "validateToolInstallation")
      .mockResolvedValue({
        ...dependency("ytDlp"),
        version: candidate,
      });
    try {
      const install = vi.fn<typeof import("../services/tools").installTool>(
        async (_id, paths, options) => {
          await options?.validate?.(paths);
          installed.ytDlp = candidate;
        },
      );
      const { tools, options } = setup({ install });
      await tools.refresh();
      await tools.autoUpdate();
      expect(install).toHaveBeenCalledOnce();
      expect(installed.ytDlp).toBe(original);
      expect(tools.info().ready).toBe(true);
      expect(options.notify).not.toHaveBeenCalled();
      expect(lastCheck).toBeNull();
    } finally {
      validate.mockRestore();
    }
  });

  it("does nothing when yt-dlp is current", async () => {
    installed.ytDlp = "2026.12.1";
    const { tools, options } = setup();
    await tools.refresh();
    await tools.autoUpdate();
    expect(options.checkUpdate).toHaveBeenCalledOnce();
    expect(options.install).not.toHaveBeenCalled();
  });
});
