import { expect, it, vi } from "vitest";
import type { Job } from "@/lib/types";
import { initJobs, jobs, jobProgress, jobLogs } from "@/stores/jobs";

it("keeps retried history jobs subscribed to progress and removes finished jobs from live memory", async () => {
  await initJobs();
  const added = vi.mocked(window.electronAPI.onJobsAdded).mock.calls[0][0];
  const state = vi.mocked(window.electronAPI.onJobState).mock.calls[0][0];
  const progress = vi.mocked(window.electronAPI.onJobProgress).mock.calls[0][0];
  const log = vi.mocked(window.electronAPI.onJobLog).mock.calls[0][0];
  const job = {
    id: "retry",
    state: "failed",
    spec: {},
    progress: { percent: 20 },
    logTail: ["previous failure"],
    finishedAt: 1,
  } as Job;
  added({ jobs: [job] });
  state({
    id: job.id,
    state: "queued",
    error: null,
    outputFile: null,
    queuePosition: 0,
    finishedAt: null,
  });
  progress({ id: job.id, progress: { percent: 55 } });
  log({ logs: [{ id: job.id, lines: ["retry progress"] }] });
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(jobs.getSnapshot().get(job.id)?.state).toBe("queued");
  expect(jobProgress.getSnapshot().get(job.id)?.percent).toBe(55);
  expect(jobLogs.getSnapshot().get(job.id)).toContain("retry progress");
  state({
    id: job.id,
    state: "completed",
    error: null,
    outputFile: "/tmp/done",
    queuePosition: null,
    finishedAt: 2,
  });
  expect(jobs.getSnapshot().has(job.id)).toBe(false);
  expect(jobProgress.getSnapshot().has(job.id)).toBe(false);
  expect(jobLogs.getSnapshot().has(job.id)).toBe(false);
});
