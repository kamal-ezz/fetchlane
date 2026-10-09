import { describe, expect, it } from "vitest";
import {
  countJobs,
  filterJobs,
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
      presetId: null,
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
      job("paused", "Interrupted before completion. Resume to continue."),
    ];
    const history = [
      job("completed"),
      job("completed"),
      job("failed"),
      job("cancelled"),
    ];

    expect(countJobs(active, history)).toEqual({
      active: 6,
      queued: 1,
      pausable: 3,
      paused: 2,
      done: 4,
      recovered: 1,
    });
  });

  it("counts only paused jobs recovered from an interrupted run", () => {
    const counts = countJobs(
      [
        job("paused", "Interrupted before completion. Resume to continue."),
        job("paused", "Some other error"),
        job("failed", "Interrupted before completion. Resume to continue."),
      ],
      [],
    );

    expect(counts.recovered).toBe(1);
  });

  it("returns zeroed buckets for an empty workspace", () => {
    expect(countJobs([], [])).toEqual({
      active: 0,
      queued: 0,
      pausable: 0,
      paused: 0,
      done: 0,
      recovered: 0,
    });
  });
});

describe("filterJobs", () => {
  const active = [job("running"), job("pausing"), job("queued")];
  const history = [job("completed"), job("failed")];

  it("lists active downloads before finished ones", () => {
    expect(
      filterJobs({ active, history, filter: "all", query: "" }).map(
        (item) => item.state,
      ),
    ).toEqual(["running", "pausing", "queued", "completed", "failed"]);
  });

  it("narrows to active or finished downloads", () => {
    expect(
      filterJobs({ active, history, filter: "active", query: "" }),
    ).toEqual(active);
    expect(
      filterJobs({ active, history, filter: "finished", query: "" }),
    ).toEqual(history);
  });

  it("finds downloads by state through search", () => {
    expect(
      filterJobs({ active, history, filter: "all", query: "failed" }),
    ).toEqual([history[1]]);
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
