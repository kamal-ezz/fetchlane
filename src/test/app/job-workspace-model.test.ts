import { filterJobsByQuery } from "@shared/job-search";
import { describe, expect, it } from "vitest";
import {
  countJobs,
  jobSectionKey,
  jobSectionLabel,
} from "@/app/job-workspace-model";
import type { Job, JobState } from "@/lib/types";

function job(state: JobState, error: string | null = null): Job {
  return {
    id: `${state}-${Math.random()}`,
    spec: {
      url: "https://example.com/v",
      format: null,
      outputTemplate: null,
      outputDir: "/tmp",
      extraArgs: [],
      title: null,
      playlistItems: null,
    },
    state,
    progress: {
      downloadedBytes: null,
      totalBytes: null,
      totalBytesEstimate: null,
      speedBps: null,
      etaSeconds: null,
      percent: null,
    },
    error,
    logTail: [],
    outputFile: null,
    queuePosition: null,
    createdAt: 1,
    finishedAt: null,
  };
}

describe("countJobs", () => {
  it("counts every active and history bucket in one pass", () => {
    const active = [
      job("running"),
      job("running"),
      job("pausing"),
      job("queued"),
      job("paused"),
      job("paused", "Some error"),
    ];
    const history = [
      job("completed"),
      job("completed"),
      job("failed"),
      job("cancelled"),
    ];

    expect(countJobs(active, history.length)).toEqual({
      active: 6,
      queued: 1,
      pausable: 3,
      paused: 2,
      done: 4,
    });
  });

  it("returns zeroed buckets for an empty workspace", () => {
    expect(countJobs([])).toEqual({
      active: 0,
      queued: 0,
      pausable: 0,
      paused: 0,
      done: 0,
    });
  });
});

describe("job sections", () => {
  it("groups active downloads apart from finished ones", () => {
    const finished = { ...job("completed"), finishedAt: Date.now() };

    expect(jobSectionKey(job("queued"))).toBe(jobSectionKey(job("paused")));
    expect(jobSectionKey(finished)).not.toBe(jobSectionKey(job("queued")));
    expect(jobSectionLabel(job("running"))).toBe("Active");
    expect(jobSectionLabel(finished)).toBe("Today");
  });
});

it("matches job fields case-insensitively", () => {
  const failed = job("failed", "Network timeout");
  const jobs = [job("queued"), failed];
  expect(filterJobsByQuery(jobs, "  TIMEOUT ")).toEqual([failed]);
  expect(filterJobsByQuery(jobs, "")).toEqual(jobs);
});
