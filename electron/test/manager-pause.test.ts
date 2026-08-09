import { EventEmitter } from "events";
import type { ChildProcess } from "child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttemptOptions, AttemptResult } from "../services/job-runner";

let nextPid = 0;

const spawned: Array<{
  child: ChildProcess;
  resolve: (result: AttemptResult) => void;
}> = [];

vi.mock("../services/job-runner", () => ({
  runYtdlpAttempt: ({ onSpawn }: AttemptOptions) => {
    const child = Object.assign(new EventEmitter(), {
      pid: 9000 + nextPid++,
      exitCode: null,
      signalCode: null,
      kill: vi.fn(() => true),
    }) as unknown as ChildProcess;
    onSpawn(child);
    return new Promise<AttemptResult>((resolve) => {
      spawned.push({ child, resolve });
    });
  },
}));

const { Manager } = await import("../services/manager");

const baseSpec = {
  url: "https://example.com/video",
  format: null,
  outputTemplate: null,
  outputDir: "/tmp",
  presetId: null,
  extraArgs: [],
  title: null,
  playlistItems: null,
};

function testYtdlp() {
  return {
    cookiesArgsForUrl: async () => [],
    proxyUrl: (override: string) => override,
    ensure: async () => ({ path: "yt-dlp", version: "test" }),
  } as never;
}

/** Runs pending microtasks plus the setImmediate that Manager.enqueue schedules. */
async function drain(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await vi.advanceTimersByTimeAsync(0);
  }
}

function abandoned(): AttemptResult {
  return { exitCode: null, lastStderrLine: null, recentStderrLines: [] };
}

beforeEach(() => {
  vi.useFakeTimers();
  spawned.length = 0;
  nextPid = 0;
});

afterEach(() => {
  spawned.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("pausing a running download", () => {
  it("signals the process group and frees the slot for the next queued job", async () => {
    const kill = vi.spyOn(process, "kill").mockReturnValue(true);
    const manager = new Manager(testYtdlp(), 1, () => {});

    const first = manager.enqueue({ ...baseSpec });
    const second = manager.enqueue({ ...baseSpec });
    await drain();
    expect(spawned).toHaveLength(1);

    const pid = spawned[0].child.pid as number;
    manager.pause(first);

    expect(kill).toHaveBeenCalledWith(-pid, "SIGTERM");
    expect(manager.listJobs().find((j) => j.id === first)?.state).toBe(
      "pausing",
    );

    // yt-dlp exits; the attempt settles even though nothing emitted "close".
    spawned[0].resolve(abandoned());
    await drain();

    expect(manager.listJobs().find((j) => j.id === first)?.state).toBe(
      "paused",
    );
    expect(spawned).toHaveLength(2);
    expect(manager.listJobs().find((j) => j.id === second)?.state).toBe(
      "running",
    );
  });

  it("escalates to SIGKILL when the tree ignores SIGTERM", async () => {
    const kill = vi.spyOn(process, "kill").mockReturnValue(true);
    const manager = new Manager(testYtdlp(), 1, () => {});

    const id = manager.enqueue({ ...baseSpec });
    await drain();
    const pid = spawned[0].child.pid as number;

    manager.pause(id);
    expect(kill).toHaveBeenCalledWith(-pid, "SIGTERM");
    expect(kill).not.toHaveBeenCalledWith(-pid, "SIGKILL");

    await vi.advanceTimersByTimeAsync(5_000);
    expect(kill).toHaveBeenCalledWith(-pid, "SIGKILL");
  });

  it("cancelling a running download kills the whole tree immediately", async () => {
    const kill = vi.spyOn(process, "kill").mockReturnValue(true);
    const manager = new Manager(testYtdlp(), 1, () => {});

    const id = manager.enqueue({ ...baseSpec });
    await drain();
    const pid = spawned[0].child.pid as number;

    manager.cancel(id);
    expect(kill).toHaveBeenCalledWith(-pid, "SIGKILL");
  });
});
