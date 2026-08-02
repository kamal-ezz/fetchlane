import { EventEmitter } from "events";
import type { ChildProcess } from "child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { spawnAndCapture, type ProcessSpawner } from "../core/process-utils";

function childProcess(): ChildProcess {
  return Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: vi.fn(() => true),
  }) as unknown as ChildProcess;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("spawnAndCapture", () => {
  it("caps combined captured output by bytes", async () => {
    const child = childProcess();
    const spawn = vi.fn<ProcessSpawner>(() => {
      queueMicrotask(() => {
        child.stdout!.emit("data", Buffer.from("ab"));
        child.stderr!.emit("data", Buffer.from("cdef"));
        child.emit("close", 0, null);
      });
      return child;
    });

    await expect(
      spawnAndCapture("tool", [], { spawn, maxBytes: 3 }),
    ).resolves.toMatchObject({
      stdout: "ab",
      stderr: "c",
      exitCode: 0,
      truncated: true,
    });
  });

  it("waits for process closure after a timeout", async () => {
    vi.useFakeTimers();
    const child = childProcess();
    const spawn = vi.fn<ProcessSpawner>(() => child);
    const pending = spawnAndCapture("tool", [], {
      spawn,
      timeoutMs: 20,
      terminationGraceMs: 100,
    });
    let settled = false;
    void pending.then(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(20);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    expect(settled).toBe(false);

    child.emit("close", null, "SIGTERM");
    await expect(pending).resolves.toMatchObject({
      exitCode: null,
      signal: "SIGTERM",
      timedOut: true,
      error: null,
    });
  });

  it("force-kills and settles when a timed-out process does not close", async () => {
    vi.useFakeTimers();
    const child = childProcess();
    const pending = spawnAndCapture("tool", [], {
      spawn: () => child,
      timeoutMs: 20,
      terminationGraceMs: 10,
    });

    await vi.advanceTimersByTimeAsync(20);
    await vi.advanceTimersByTimeAsync(10);
    expect(child.kill).toHaveBeenNthCalledWith(1, "SIGTERM");
    expect(child.kill).toHaveBeenNthCalledWith(2, "SIGKILL");

    await vi.advanceTimersByTimeAsync(250);
    await expect(pending).resolves.toMatchObject({
      exitCode: null,
      signal: null,
      timedOut: true,
    });
  });
});
