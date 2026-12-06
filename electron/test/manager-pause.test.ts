import { EventEmitter } from "events";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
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
const { JobsDb } = await import("../services/db");

const baseSpec = {
  url: "https://example.com/video",
  format: null,
  outputTemplate: null,
  outputDir: "/tmp",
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
  it("refreshes a rejected media URL with bounded retries and preserves the selected format", async () => {
    const manager = new Manager(testYtdlp(), 1, () => {});
    manager.setNetworkOptions({ retries: 1 });
    manager.enqueue({
      ...baseSpec,
      url: "https://www.youtube.com/watch?v=example",
      format: "394+140",
    });
    await drain();
    const result = {
      exitCode: 1,
      lastStderrLine:
        "ERROR: unable to download video data: HTTP Error 403: Forbidden",
      recentStderrLines: [
        "ERROR: unable to download video data: HTTP Error 403: Forbidden",
      ],
    };
    spawned[0].resolve(result);
    await drain();
    await vi.advanceTimersByTimeAsync(1500);
    await drain();
    expect(spawned).toHaveLength(2);
    expect(spawned[1].args).toContain("394+140");
    expect(spawned[1].args.at(-1)).toBe(
      "https://www.youtube.com/watch?v=example",
    );
    spawned[1].resolve(result);
    await drain();
    await vi.advanceTimersByTimeAsync(10000);
    expect(spawned).toHaveLength(2);
    expect(manager.listJobs()[0]?.state).toBe("failed");
  });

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

describe("suspending downloads for an app quit", () => {
  it("puts running jobs back at the front of the queue and leaves queued ones queued", async () => {
    vi.spyOn(process, "kill").mockReturnValue(true);
    const manager = new Manager(testYtdlp(), 2, () => {});

    const first = manager.enqueue({ ...baseSpec });
    const second = manager.enqueue({ ...baseSpec });
    const waiting = manager.enqueue({ ...baseSpec });
    await drain();
    expect(spawned).toHaveLength(2);

    const suspended = manager.suspendForShutdown();
    for (const attempt of spawned) attempt.resolve(abandoned());
    await drain();
    await suspended;

    const state = (id: string) =>
      manager.listJobs().find((job) => job.id === id)?.state;
    expect([state(first), state(second), state(waiting)]).toEqual([
      "queued",
      "queued",
      "queued",
    ]);
    expect(manager.queuedIds()).toEqual([first, second, waiting]);
    // Nothing new starts while the app is quitting.
    expect(spawned).toHaveLength(2);
  });

  it("restores the same queue order on the next launch", async () => {
    vi.spyOn(process, "kill").mockReturnValue(true);
    const directory = mkdtempSync(join(tmpdir(), "fetchlane-quit-"));
    try {
      const db = new JobsDb(directory);
      const manager = new Manager(testYtdlp(), 1, () => {}, db);
      const running = manager.enqueue({ ...baseSpec, title: "running" });
      const waiting = manager.enqueue({ ...baseSpec, title: "waiting" });
      await drain();

      const suspended = manager.suspendForShutdown();
      spawned[0].resolve(abandoned());
      await drain();
      await suspended;
      db.close();

      const reopened = new JobsDb(directory);
      const relaunched = new Manager(testYtdlp(), 0, () => {}, reopened);
      expect(relaunched.queuedIds()).toEqual([running, waiting]);
      expect(relaunched.listJobs().every((job) => job.error === null)).toBe(
        true,
      );
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps a job the user was already pausing paused", async () => {
    vi.spyOn(process, "kill").mockReturnValue(true);
    const manager = new Manager(testYtdlp(), 1, () => {});

    const id = manager.enqueue({ ...baseSpec });
    await drain();
    manager.pause(id);

    const suspended = manager.suspendForShutdown();
    spawned[0].resolve(abandoned());
    await drain();
    await suspended;

    expect(manager.listJobs().find((job) => job.id === id)?.state).toBe(
      "paused",
    );
    expect(manager.queuedIds()).toEqual([]);
  });

  it("does not restart work when dependencies become ready during the quit", async () => {
    vi.spyOn(process, "kill").mockReturnValue(true);
    const manager = new Manager(testYtdlp(), 1, () => {});
    manager.setReady(false);
    manager.enqueue({ ...baseSpec });

    await manager.suspendForShutdown();
    manager.setReady(true);
    await drain();

    expect(spawned).toHaveLength(0);
  });
});
