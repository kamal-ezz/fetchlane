import { beforeAll, expect, it, vi } from "vitest";
import type { Job } from "@/lib/types";
import { historyRevision, initJobs, jobLogs, jobProgress } from "@/stores/jobs";

type Listener = (data: unknown) => void;
let added: Listener;
let state: Listener;
let progress: Listener;
let log: Listener;

beforeAll(async () => {
  await initJobs();
  added = vi.mocked(window.electronAPI.onJobsAdded).mock.calls[0][0];
  state = vi.mocked(window.electronAPI.onJobState).mock.calls[0][0];
  progress = vi.mocked(window.electronAPI.onJobProgress).mock.calls[0][0];
  log = vi.mocked(window.electronAPI.onJobLog).mock.calls[0][0];
});

function job(id: string, patch: Partial<Job> = {}): Job {
  return {
    id,
    state: "running",
    spec: {},
    progress: { percent: 0 },
    logTail: [],
    finishedAt: null,
    ...patch,
  } as Job;
}

function nextFrame(): Promise<unknown> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

it("reloads history for the first finished job and once more for the rest of a burst", () => {
  vi.useFakeTimers();
  try {
    const ids = ["done-1", "done-2", "done-3", "done-4"];
    added({ jobs: ids.map((id) => job(id)) });
    const before = historyRevision.getSnapshot();

    for (const id of ids) {
      state({
        id,
        state: "completed",
        error: null,
        outputFile: null,
        queuePosition: null,
        finishedAt: 1,
      });
    }
    expect(historyRevision.getSnapshot()).toBe(before + 1);

    vi.advanceTimersByTime(300);
    expect(historyRevision.getSnapshot()).toBe(before + 2);
    vi.advanceTimersByTime(300);
    expect(historyRevision.getSnapshot()).toBe(before + 2);
  } finally {
    vi.useRealTimers();
  }
});

it("does not reload history when unfinished jobs are added", () => {
  const before = historyRevision.getSnapshot();

  added({ jobs: [job("new", { state: "queued" })] });

  expect(historyRevision.getSnapshot()).toBe(before);
});

it("applies a frame's progress events as one store update", async () => {
  added({ jobs: [job("a"), job("b")] });
  const updates = vi.fn();
  const unsubscribe = jobProgress.subscribe(updates);

  progress({ id: "a", progress: { percent: 10 } });
  progress({ id: "a", progress: { percent: 20 } });
  progress({ id: "b", progress: { percent: 30 } });
  expect(updates).not.toHaveBeenCalled();
  await nextFrame();
  unsubscribe();

  expect(updates).toHaveBeenCalledTimes(1);
  expect(jobProgress.getSnapshot().get("a")?.percent).toBe(20);
  expect(jobProgress.getSnapshot().get("b")?.percent).toBe(30);
});

it("does not repeat buffered log lines that an added job already carries", async () => {
  log({ logs: [{ id: "retry", lines: ["retry requested"] }] });
  added({
    jobs: [
      job("retry", {
        state: "failed",
        logTail: ["previous failure", "retry requested"],
      }),
    ],
  });
  await nextFrame();

  expect(jobLogs.getSnapshot().get("retry")).toEqual([
    "previous failure",
    "retry requested",
  ]);
});
