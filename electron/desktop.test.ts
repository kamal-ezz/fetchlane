import { describe, expect, it } from "vitest";
import { extractClipboardUrl, notificationForJob } from "./desktop";
import type { Job } from "./manager";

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

describe("extractClipboardUrl", () => {
  it("accepts trimmed HTTP and HTTPS URLs", () => {
    expect(extractClipboardUrl("  https://example.com/video  ")).toBe(
      "https://example.com/video",
    );
    expect(extractClipboardUrl("http://example.com")).toBe(
      "http://example.com/",
    );
  });

  it("rejects non-web URLs, prose, and oversized clipboard text", () => {
    expect(extractClipboardUrl("javascript:alert(1)")).toBeNull();
    expect(extractClipboardUrl("watch https://example.com now")).toBeNull();
    expect(extractClipboardUrl(`https://example.com/${"a".repeat(9_000)}`)).toBeNull();
  });
});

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
