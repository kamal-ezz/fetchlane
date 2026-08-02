import { EventEmitter } from "events";
import type { ChildProcess } from "child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runYtdlpAttempt, type AttemptSpawner } from "../services/job-runner";

function childProcess(): ChildProcess {
  return Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    pid: 4242,
    exitCode: null,
    signalCode: null,
    kill: vi.fn(() => true),
  }) as unknown as ChildProcess;
}

function attempt(child: ChildProcess) {
  const spawn: AttemptSpawner = () => child;
  return runYtdlpAttempt({
    binPath: "yt-dlp",
    args: [],
    onSpawn: () => {},
    onLine: (line) => line,
    spawn,
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("runYtdlpAttempt", () => {
  it("resolves normally when the process closes its pipes", async () => {
    const child = childProcess();
    const pending = attempt(child);

    child.stderr?.emit("data", Buffer.from("ERROR: boom\n"));
    child.emit("exit", 1, null);
    child.emit("close", 1, null);

    await expect(pending).resolves.toMatchObject({
      exitCode: 1,
      lastStderrLine: "ERROR: boom",
    });
  });

  it("still settles when a surviving grandchild holds the pipes open", async () => {
    vi.useFakeTimers();
    const child = childProcess();
    const pending = attempt(child);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });

    // yt-dlp exits, but an orphaned ffmpeg keeps our stdio pipes open,
    // so "close" never arrives.
    child.emit("exit", null, "SIGTERM");
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(2_000);
    await expect(pending).resolves.toMatchObject({ exitCode: null });
  });

  it("prefers the close event when it arrives within the drain window", async () => {
    vi.useFakeTimers();
    const child = childProcess();
    const pending = attempt(child);

    child.emit("exit", 0, null);
    await vi.advanceTimersByTimeAsync(100);
    child.emit("close", 0, null);

    await expect(pending).resolves.toMatchObject({ exitCode: 0 });
  });
});
