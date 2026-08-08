import { EventEmitter } from "events";
import type { ChildProcess } from "child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { terminateProcessTree } from "../services/process-tree";

function childProcess(overrides: Partial<ChildProcess> = {}): ChildProcess {
  return Object.assign(new EventEmitter(), {
    pid: 4242,
    exitCode: null,
    signalCode: null,
    kill: vi.fn(() => true),
    ...overrides,
  }) as unknown as ChildProcess;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("terminateProcessTree", () => {
  it("signals the whole process group so yt-dlp's ffmpeg child dies too", () => {
    const kill = vi.spyOn(process, "kill").mockReturnValue(true);
    const child = childProcess();

    terminateProcessTree(child, "SIGTERM");

    expect(kill).toHaveBeenCalledWith(-4242, "SIGTERM");
    expect(child.kill).not.toHaveBeenCalled();
  });

  it("falls back to the single process when the group is already gone", () => {
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
    });
    const child = childProcess();

    terminateProcessTree(child, "SIGKILL");

    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("does nothing once the process has already exited", () => {
    const kill = vi.spyOn(process, "kill").mockReturnValue(true);
    const child = childProcess({ exitCode: 0 });

    terminateProcessTree(child, "SIGTERM");

    expect(kill).not.toHaveBeenCalled();
    expect(child.kill).not.toHaveBeenCalled();
  });
});
