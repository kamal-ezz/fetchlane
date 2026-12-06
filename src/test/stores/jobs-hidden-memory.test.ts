import { setImmediate } from "node:timers/promises";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import { emptyProgress } from "@shared/job.types";
import { jobFixture } from "../fixtures/job";
import { initJobs, jobLogs, jobProgress } from "@/stores/jobs";

it("releases finished jobs' buffered updates while the window remains hidden", async () => {
  await initJobs();
  const added = vi.mocked(window.electronAPI.onJobsAdded).mock.calls[0][0];
  const state = vi.mocked(window.electronAPI.onJobState).mock.calls[0][0];
  const progress = vi.mocked(window.electronAPI.onJobProgress).mock.calls[0][0];
  const log = vi.mocked(window.electronAPI.onJobLog).mock.calls[0][0];
  const visibility = Object.getOwnPropertyDescriptor(
    document,
    "visibilityState",
  );
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "hidden",
  });
  document.dispatchEvent(new Event("visibilitychange"));
  setFlagsFromString("--expose-gc");
  const collectGarbage: () => void = runInNewContext("gc");
  try {
    const references = (["completed", "cancelled", "failed"] as const).flatMap(
      (terminal, i) => {
        const id = `hidden-${i}`;
        added({ jobs: [jobFixture(id)] });
        const update = { ...emptyProgress(), percent: 50 };
        progress({ id, progress: update });
        log({ logs: [{ id, lines: ["buffered download output"] }] });
        state({
          id,
          state: terminal,
          error: null,
          outputFile: null,
          queuePosition: null,
          finishedAt: 1,
        });
        // The main process can flush throttled progress after the terminal state.
        const lateUpdate = { ...emptyProgress(), percent: 100 };
        progress({ id, progress: lateUpdate });
        log({ logs: [{ id, lines: ["late output"] }] });
        return [new WeakRef(update), new WeakRef(lateUpdate)];
      },
    );
    // Cross an event-loop turn so WeakRef's current-job protection has ended.
    for (let attempt = 0; attempt < 3; attempt++) {
      await setImmediate();
      collectGarbage();
    }
    expect(references.map((reference) => reference.deref())).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    const updateLogs = vi.spyOn(jobLogs, "replace");
    const updateProgress = vi.spyOn(jobProgress, "replace");
    try {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      });
      document.dispatchEvent(new Event("visibilitychange"));
      expect(updateLogs).not.toHaveBeenCalled();
      expect(updateProgress).not.toHaveBeenCalled();
    } finally {
      updateLogs.mockRestore();
      updateProgress.mockRestore();
    }
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    added({ jobs: [jobFixture("unfinished")] });
    progress({
      id: "unfinished",
      progress: { ...emptyProgress(), percent: 75 },
    });
    log({ logs: [{ id: "unfinished", lines: ["still downloading"] }] });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(jobProgress.getState().get("unfinished")?.percent).toBe(75);
    expect(jobLogs.getState().get("unfinished")).toEqual(["still downloading"]);
  } finally {
    setFlagsFromString("--no-expose-gc");
    if (visibility)
      Object.defineProperty(document, "visibilityState", visibility);
    else Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  }
});
