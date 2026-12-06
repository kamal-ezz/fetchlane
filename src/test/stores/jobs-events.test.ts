import { expect, it, vi } from "vitest";
import { jobFixture } from "../fixtures/job";
import {
  applyJobState,
  initJobs,
  jobs,
  jobProgress,
  jobLogs,
} from "@/stores/jobs";

it("clears a stale output file when the main process sends null", () => {
  const updated = applyJobState(
    jobFixture("job-1", { outputFile: "/tmp/stale.mp4" }),
    {
      id: "job-1",
      state: "running",
      error: null,
      outputFile: null,
      queuePosition: null,
      finishedAt: null,
    },
  );
  expect(updated.outputFile).toBeNull();
});

it("keeps retried history jobs subscribed to progress and removes finished jobs from live memory", async () => {
  await initJobs();
  const added = vi.mocked(window.electronAPI.onJobsAdded).mock.calls[0][0];
  const state = vi.mocked(window.electronAPI.onJobState).mock.calls[0][0];
  const progress = vi.mocked(window.electronAPI.onJobProgress).mock.calls[0][0];
  const log = vi.mocked(window.electronAPI.onJobLog).mock.calls[0][0];
  const job = jobFixture("retry", {
    state: "failed",
    logTail: ["previous failure"],
    finishedAt: 1,
  });
  added({ jobs: [job] });
  state({
    id: job.id,
    state: "queued",
    error: null,
    outputFile: null,
    queuePosition: 0,
    finishedAt: null,
  });
  progress({ id: job.id, progress: { ...job.progress, percent: 55 } });
  log({ logs: [{ id: job.id, lines: ["retry progress"] }] });
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(jobs.getState().get(job.id)?.state).toBe("queued");
  expect(jobProgress.getState().get(job.id)?.percent).toBe(55);
  expect(jobLogs.getState().get(job.id)).toContain("retry progress");
  state({
    id: job.id,
    state: "completed",
    error: null,
    outputFile: "/tmp/done",
    queuePosition: null,
    finishedAt: 2,
  });
  expect(jobs.getState().has(job.id)).toBe(false);
  expect(jobProgress.getState().has(job.id)).toBe(false);
  expect(jobLogs.getState().has(job.id)).toBe(false);
});
