import { expect, it, vi } from "vitest";
import type { Job } from "@/lib/types";
import { jobFixture } from "../fixtures/job";
import { initJobs, jobs } from "@/stores/jobs";

it("applies events that arrive while the first job list loads after it", async () => {
  let resolveList: (list: Job[]) => void = () => undefined;
  vi.mocked(window.electronAPI.listJobs).mockReturnValueOnce(
    new Promise((resolve) => {
      resolveList = resolve;
    }),
  );
  const ready = initJobs();
  const state = vi.mocked(window.electronAPI.onJobState).mock.calls[0][0];
  const positions = vi.mocked(window.electronAPI.onJobPositions).mock
    .calls[0][0];

  state({
    id: "a",
    state: "paused",
    error: null,
    outputFile: null,
    queuePosition: null,
    finishedAt: null,
  });
  positions({ positions: [["b", 0]] });
  resolveList([
    jobFixture("a", { state: "running" }),
    jobFixture("b", { state: "queued", queuePosition: 3 }),
  ]);
  await ready;

  expect(jobs.getState().get("a")?.state).toBe("paused");
  expect(jobs.getState().get("b")?.queuePosition).toBe(0);
});
