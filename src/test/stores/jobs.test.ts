import { describe, expect, it } from "vitest";
import type { Job } from "@/lib/types";
import { applyJobState } from "@/stores/jobs";

describe("applyJobState", () => {
  it("clears a stale output file when the main process sends null", () => {
    const job = {
      id: "job-1",
      spec: {
        url: "https://example.com/video.m3u8",
        format: null,
        outputTemplate: null,
        outputDir: "/tmp",
        presetId: null,
        extraArgs: [],
        title: null,
        playlistItems: null,
      },
      state: "running",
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
      outputFile: "/tmp/stale.mp4",
      queuePosition: null,
      createdAt: 1,
      finishedAt: null,
    } satisfies Job;

    const updated = applyJobState(job, {
      id: job.id,
      state: "running",
      error: null,
      outputFile: null,
      queuePosition: null,
      finishedAt: null,
      requestContext: null,
    });

    expect(updated.outputFile).toBeNull();
  });
});
