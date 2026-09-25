import { EventEmitter } from "events";
import type { ChildProcess } from "child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttemptOptions, AttemptResult } from "../services/job-runner";

let nextPid = 0;

const spawned: Array<{
  child: ChildProcess;
  args: string[];
  resolve: (result: AttemptResult) => void;
}> = [];

vi.mock("../services/job-runner", () => ({
  runYtdlpAttempt: ({ onSpawn, args }: AttemptOptions) => {
    const child = Object.assign(new EventEmitter(), {
      pid: 9000 + nextPid++,
      exitCode: null,
      signalCode: null,
      kill: vi.fn(() => true),
    }) as unknown as ChildProcess;
    onSpawn(child);
    return new Promise<AttemptResult>((resolve) => {
      spawned.push({ child, args, resolve });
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
    proxyUrl: (override: string) => override,
    runtimeArgs: () => [],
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

function failed(): AttemptResult {
  return {
    exitCode: 1,
    lastStderrLine: "ERROR: Unsupported URL",
    recentStderrLines: ["ERROR: Unsupported URL"],
  };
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

// Retrying in place is what lets yt-dlp continue from the partial file it left
// behind, so the job has to keep its id instead of being replaced by a copy.
describe("retrying a failed download", () => {
  it("requeues the original job id", async () => {
    const manager = new Manager(testYtdlp(), 1, () => {});
    const id = manager.enqueue({ ...baseSpec });
    await drain();

    spawned[0].resolve(failed());
    await drain();
    expect(manager.listJobs()[0]?.state).toBe("failed");

    manager.retry(id);
    await drain();

    expect(manager.listJobs().map((job) => job.id)).toEqual([id]);
    expect(manager.listJobs()[0]?.state).toBe("running");
    expect(spawned[1]?.args).not.toContain("--force-overwrites");
  });

  it("requeues a cancelled job", async () => {
    const manager = new Manager(testYtdlp(), 1, () => {});
    const id = manager.enqueue({ ...baseSpec });
    await drain();

    manager.cancel(id);
    spawned[0].resolve(abandoned());
    await drain();
    expect(manager.listJobs()[0]?.state).toBe("cancelled");

    manager.retry(id);
    await drain();

    expect(spawned).toHaveLength(2);
    expect(manager.listJobs()[0]?.state).toBe("running");
  });

  // The files left behind by a failed merge are what broke it, so resuming
  // from them would fail the same way.
  it("re-downloads from scratch after a merge failure, then resumes", async () => {
    const manager = new Manager(testYtdlp(), 1, () => {});
    const id = manager.enqueue({ ...baseSpec });
    await drain();

    spawned[0].resolve({
      exitCode: 1,
      lastStderrLine: "ERROR: Postprocessing: Conversion failed!",
      recentStderrLines: ["ERROR: Postprocessing: Conversion failed!"],
    });
    await drain();
    manager.retry(id);
    await drain();
    expect(spawned[1]?.args).toContain("--force-overwrites");

    spawned[1].resolve({
      exitCode: 1,
      lastStderrLine: "ERROR: HTTP Error 503: Service Unavailable",
      recentStderrLines: ["ERROR: HTTP Error 503: Service Unavailable"],
    });
    await drain();
    await vi.advanceTimersByTimeAsync(10_000);
    await drain();

    expect(spawned).toHaveLength(3);
    expect(spawned[2]?.args).not.toContain("--force-overwrites");
  });

  it("does not auto-retry because its own notes quote fragment options", async () => {
    const manager = new Manager(testYtdlp(), 1, () => {});
    manager.enqueue({ ...baseSpec });
    await drain();

    spawned[0].resolve(failed());
    await drain();

    expect(spawned).toHaveLength(1);
    expect(manager.listJobs()[0]?.state).toBe("failed");
  });

  it("ignores a retry for a job that has not failed", async () => {
    const manager = new Manager(testYtdlp(), 1, () => {});
    const id = manager.enqueue({ ...baseSpec });
    await drain();

    manager.retry(id);
    await drain();

    expect(spawned).toHaveLength(1);
    expect(manager.listJobs()[0]?.state).toBe("running");
  });
});
