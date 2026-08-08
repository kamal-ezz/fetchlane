import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useLiveJobProgress } from "@/features/queue/use-live-job-progress";
import type { Job, JobState, Progress } from "@/lib/types";

function job(state: JobState, progress: Partial<Progress> = {}): Job {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    spec: {
      url: "https://example.com/video",
      format: null,
      outputTemplate: null,
      outputDir: "/tmp",
      presetId: null,
      extraArgs: [],
      title: "Example video",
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
      ...progress,
    },
    error: null,
    logTail: [],
    outputFile: null,
    queuePosition: null,
    createdAt: 0,
    finishedAt: null,
  };
}

function live(...args: Parameters<typeof job>) {
  return renderHook(() => useLiveJobProgress(job(...args))).result.current;
}

describe("useLiveJobProgress", () => {
  it("hides the bar for queued jobs that have no measured progress", () => {
    expect(live("queued").showBar).toBe(false);
  });

  it("hides the bar for paused jobs that never reported bytes", () => {
    expect(live("paused").showBar).toBe(false);
  });

  it("shows an indeterminate bar for a running job with no totals", () => {
    const progress = live("running");

    expect(progress.showBar).toBe(true);
    expect(progress.indeterminate).toBe(true);
    expect(progress.percent).toBeNull();
  });

  it("shows a measured bar once progress is known", () => {
    const progress = live("paused", {
      downloadedBytes: 25,
      totalBytes: 100,
      percent: 25,
    });

    expect(progress.showBar).toBe(true);
    expect(progress.indeterminate).toBe(false);
    expect(progress.percent).toBe(25);
  });

  it("treats completed jobs as fully measured", () => {
    const progress = live("completed");

    expect(progress.showBar).toBe(true);
    expect(progress.indeterminate).toBe(false);
    expect(progress.percent).toBe(100);
  });

  it("does not report a zero-byte download as complete", () => {
    expect(
      live("running", { downloadedBytes: 0, totalBytes: 0 }).percent,
    ).toBeNull();
  });
});
