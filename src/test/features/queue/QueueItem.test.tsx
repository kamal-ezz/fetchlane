import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import QueueItem from "@/features/queue/QueueItem";
import type { Job } from "@/lib/types";
import { jobLogs, jobProgress } from "@/stores/jobs";

const completedJob: Job = {
  id: "00000000-0000-0000-0000-000000000001",
  spec: {
    url: "https://example.com/video",
    format: "best",
    outputTemplate: "%(title)s.%(ext)s",
    outputDir: "/tmp",
    extraArgs: [],
    title: "Example video",
    playlistItems: null,
  },
  state: "completed",
  progress: {
    downloadedBytes: 100,
    totalBytes: 100,
    totalBytesEstimate: null,
    speedBps: null,
    etaSeconds: null,
    percent: 100,
  },
  error: null,
  logTail: ["done"],
  outputFile: "/tmp/video.mp4",
  queuePosition: null,
  createdAt: Date.now() - 1000,
  finishedAt: Date.now(),
};

afterEach(() => {
  jobProgress.replace(new Map());
  jobLogs.replace(new Map());
});

describe("QueueItem", () => {
  it("offers editing instead of retrying a job with missing saved options", () => {
    render(
      <QueueItem
        job={{
          ...completedJob,
          state: "failed",
          spec: { ...completedJob.spec, url: "", outputDir: "" },
        }}
        onDownloadAgain={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: "Retry download" })).toBeNull();
    expect(screen.getByRole("button", { name: "Edit download" })).toBeTruthy();
  });
  it("shows one plain progress bar without fragment counts", () => {
    render(
      <QueueItem
        job={{
          ...completedJob,
          state: "running",
          finishedAt: null,
          progress: { ...completedJob.progress, downloadedBytes: 25 },
        }}
      />,
    );

    expect(screen.queryByText(/Fragment/)).toBeNull();
    expect(screen.getByText("25.0%")).toBeTruthy();
    expect(
      screen.getByRole("progressbar", { name: "Progress for Example video" }),
    ).toBeTruthy();
  });

  it("updates one job from the dedicated progress store", () => {
    const running = {
      ...completedJob,
      state: "running",
      finishedAt: null,
      progress: { ...completedJob.progress, percent: 10 },
    } satisfies Job;
    jobProgress.replace(
      new Map([
        [running.id, { ...running.progress, percent: 25, downloadedBytes: 25 }],
      ]),
    );
    render(<QueueItem job={running} />);

    expect(screen.getByText("25.0%")).toBeTruthy();

    act(() => {
      jobProgress.replace(
        new Map([
          [
            running.id,
            { ...running.progress, percent: 50, downloadedBytes: 50 },
          ],
        ]),
      );
    });

    expect(screen.getByText("50.0%")).toBeTruthy();
  });
});
