import { EventEmitter } from "events";
import type { ChildProcess } from "child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkFfmpegDependency,
  ffmpegInstallationGuidance,
  type FfmpegSpawner,
} from "../core/dependencies";

function childProcess(): ChildProcess {
  return Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: vi.fn(() => true),
  }) as unknown as ChildProcess;
}

function emitVersion(child: ChildProcess, version = "ffmpeg version 7.1.1"): void {
  queueMicrotask(() => {
    child.stdout!.emit("data", Buffer.from(`${version}\nconfiguration: test\n`));
    child.emit("close", 0);
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("checkFfmpegDependency", () => {
  it("reports a ready FFmpeg found on PATH without using a shell", async () => {
    const child = childProcess();
    const spawn = vi.fn<FfmpegSpawner>(() => {
      emitVersion(child);
      return child;
    });

    const health = await checkFfmpegDependency({
      platform: "linux",
      env: { PATH: "/usr/bin" },
      spawn,
      resolvePath: () => "/usr/bin/ffmpeg",
    });

    expect(spawn).toHaveBeenCalledWith(
      "ffmpeg",
      ["-version"],
      expect.objectContaining({ shell: false }),
    );
    expect(health).toMatchObject({
      name: "ffmpeg",
      phase: "ready",
      status: "ready",
      version: "ffmpeg version 7.1.1",
      path: "/usr/bin/ffmpeg",
      error: null,
    });
  });

  it("reports a missing command and Linux installation guidance", async () => {
    const child = childProcess();
    const spawn = vi.fn<FfmpegSpawner>(() => {
      queueMicrotask(() => {
        const error = Object.assign(new Error("spawn ffmpeg ENOENT"), {
          code: "ENOENT",
        });
        child.emit("error", error);
      });
      return child;
    });

    const health = await checkFfmpegDependency({
      platform: "linux",
      spawn,
      resolvePath: () => null,
    });

    expect(health).toMatchObject({
      phase: "missing",
      status: "missing",
      path: null,
      version: null,
      message: "FFmpeg was not found on PATH.",
    });
    expect(health.installationGuidance).toContain("apt, dnf, or pacman");
  });

  it("reports a failed version command as an error", async () => {
    const child = childProcess();
    const spawn = vi.fn<FfmpegSpawner>(() => {
      queueMicrotask(() => {
        child.stderr!.emit("data", Buffer.from("invalid executable\n"));
        child.emit("close", 1);
      });
      return child;
    });

    const health = await checkFfmpegDependency({
      platform: "darwin",
      spawn,
      resolvePath: () => "/opt/homebrew/bin/ffmpeg",
    });

    expect(health).toMatchObject({
      phase: "error",
      path: "/opt/homebrew/bin/ffmpeg",
      error: "invalid executable",
    });
  });

  it("terminates a version command that exceeds the timeout", async () => {
    vi.useFakeTimers();
    const child = childProcess();
    child.kill = vi.fn(() => {
      queueMicrotask(() => child.emit("close", null, "SIGTERM"));
      return true;
    });
    const spawn = vi.fn<FfmpegSpawner>(() => child);
    const checking = checkFfmpegDependency({
      timeoutMs: 20,
      spawn,
      resolvePath: () => null,
    });

    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(20);

    await expect(checking).resolves.toMatchObject({
      phase: "error",
      message: "FFmpeg did not respond before the check timed out.",
    });
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
  });
});

describe("ffmpegInstallationGuidance", () => {
  it("has platform-specific guidance", () => {
    expect(ffmpegInstallationGuidance("win32")).toContain("bin folder to PATH");
    expect(ffmpegInstallationGuidance("darwin")).toContain("brew install ffmpeg");
  });
});
