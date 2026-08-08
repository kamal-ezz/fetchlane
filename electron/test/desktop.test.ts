import { describe, expect, it } from "vitest";
import { notificationForJob } from "../core/desktop";
import type { Job } from "../services/manager.types";

function job(state: Job["state"], patch: Partial<Job> = {}): Job {
  return {
    id: "job-1",
    spec: {
      url: "https://example.com/watch?v=1",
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
    },
    error: null,
    logTail: [],
    outputFile: null,
    queuePosition: null,
    createdAt: 1,
    finishedAt: null,
    ...patch,
  };
}

describe("notificationForJob", () => {
  it("creates completion and failure notifications", () => {
    expect(notificationForJob(job("completed"))).toEqual({
      title: "Download complete",
      body: "Example video",
    });
    expect(
      notificationForJob(job("failed", { error: "Check your connection." })),
    ).toEqual({
      title: "Download failed",
      body: "Example video: Check your connection.",
    });
  });

  it("does not notify for non-terminal progress states", () => {
    expect(notificationForJob(job("running"))).toBeNull();
    expect(notificationForJob(job("cancelled"))).toBeNull();
  });
});
