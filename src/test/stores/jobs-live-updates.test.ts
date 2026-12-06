import { beforeAll, expect, it, vi } from "vitest";
import { jobFixture } from "../fixtures/job";
import { emptyProgress } from "@shared/job.types";
import { historyRevision, initJobs, jobLogs, jobProgress } from "@/stores/jobs";

let added: Parameters<Window["electronAPI"]["onJobsAdded"]>[0];
let state: Parameters<Window["electronAPI"]["onJobState"]>[0];
let progress: Parameters<Window["electronAPI"]["onJobProgress"]>[0];
let log: Parameters<Window["electronAPI"]["onJobLog"]>[0];

beforeAll(async () => {
  await initJobs();
  added = vi.mocked(window.electronAPI.onJobsAdded).mock.calls[0][0];
  state = vi.mocked(window.electronAPI.onJobState).mock.calls[0][0];
  progress = vi.mocked(window.electronAPI.onJobProgress).mock.calls[0][0];
  log = vi.mocked(window.electronAPI.onJobLog).mock.calls[0][0];
});

function nextFrame(): Promise<unknown> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

it("reloads history for the first finished job and once more for the rest of a burst", () => {
  vi.useFakeTimers();
  try {
    const ids = ["done-1", "done-2", "done-3", "done-4"];
    added({ jobs: ids.map((id) => jobFixture(id)) });
    const before = historyRevision.getState();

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
    expect(historyRevision.getState()).toBe(before + 1);

    vi.advanceTimersByTime(300);
    expect(historyRevision.getState()).toBe(before + 2);
    vi.advanceTimersByTime(300);
    expect(historyRevision.getState()).toBe(before + 2);
  } finally {
    vi.useRealTimers();
  }
});

it("does not reload history when unfinished jobs are added", () => {
  const before = historyRevision.getState();

  added({ jobs: [jobFixture("new", { state: "queued" })] });

  expect(historyRevision.getState()).toBe(before);
});

it("applies a frame's progress events as one store update", async () => {
  added({ jobs: [jobFixture("a"), jobFixture("b")] });
  const updates = vi.fn();
  const unsubscribe = jobProgress.subscribe(updates);

  progress({ id: "a", progress: { ...emptyProgress(), percent: 10 } });
  progress({ id: "a", progress: { ...emptyProgress(), percent: 20 } });
  progress({ id: "b", progress: { ...emptyProgress(), percent: 30 } });
  expect(updates).not.toHaveBeenCalled();
  await nextFrame();
  unsubscribe();

  expect(updates).toHaveBeenCalledTimes(1);
  expect(jobProgress.getState().get("a")?.percent).toBe(20);
  expect(jobProgress.getState().get("b")?.percent).toBe(30);
});

it("does not repeat buffered log lines that an added job already carries", async () => {
  log({ logs: [{ id: "retry", lines: ["retry requested"] }] });
  added({
    jobs: [
      jobFixture("retry", {
        state: "failed",
        logTail: ["previous failure", "retry requested"],
      }),
    ],
  });
  await nextFrame();

  expect(jobLogs.getState().get("retry")).toEqual([
    "previous failure",
    "retry requested",
  ]);
});
