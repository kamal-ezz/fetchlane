import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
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
    presetId: "best",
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
  jobProgress.set(new Map());
  jobLogs.set(new Map());
});

describe("QueueItem", () => {
  it("provides named actions and expandable job details", async () => {
    const onDownloadAgain = vi.fn();
    render(<QueueItem job={completedJob} onDownloadAgain={onDownloadAgain} />);

    expect(
      screen.getByRole("button", { name: "Play downloaded file" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Show download in folder" }),
    ).toBeTruthy();
    const details = screen.getByRole("button", { name: "Show job details" });
    await userEvent.click(details);
    expect(screen.getByText("https://example.com/video")).toBeTruthy();
    expect(details.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(
      screen.getByRole("button", { name: "Download again with options" }),
    );
    expect(onDownloadAgain).toHaveBeenCalledWith(completedJob);
  });

  it("shows segmented progress for fragmented downloads", () => {
    render(
      <QueueItem
        job={{
          ...completedJob,
          state: "running",
          finishedAt: null,
          progress: {
            ...completedJob.progress,
            percent: 37.5,
            fragmentIndex: 3,
            fragmentCount: 8,
          },
        }}
      />,
    );

    expect(screen.getByText("Fragment 3 / 8")).toBeTruthy();
    const progress = screen.getByRole("progressbar", {
      name: "Fragment progress for Example video",
    });
    expect(progress.getAttribute("aria-valuenow")).toBe("3");
    expect(progress.children).toHaveLength(8);
  });

  it("updates one job from the dedicated progress store", () => {
    const running = {
      ...completedJob,
      state: "running",
      finishedAt: null,
      progress: { ...completedJob.progress, percent: 10 },
    } satisfies Job;
    jobProgress.set(
      new Map([
        [running.id, { ...running.progress, percent: 25, downloadedBytes: 25 }],
      ]),
    );
    render(<QueueItem job={running} />);

    expect(screen.getByText("25.0%")).toBeTruthy();

    act(() => {
      jobProgress.set(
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
