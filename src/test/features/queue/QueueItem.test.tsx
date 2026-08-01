// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import QueueItem from "@/features/queue/QueueItem";
import type { Job } from "@/lib/types";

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

describe("QueueItem", () => {
  it("provides named actions and expandable job details", async () => {
    const onDownloadAgain = vi.fn();
    render(
      <QueueItem job={completedJob} onDownloadAgain={onDownloadAgain} />,
    );

    expect(screen.getByRole("button", { name: "Play downloaded file" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show download in folder" })).toBeTruthy();
    const details = screen.getByRole("button", { name: "Show job details" });
    await userEvent.click(details);
    expect(screen.getByText("https://example.com/video")).toBeTruthy();
    expect(details.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(
      screen.getByRole("button", { name: "Download again with options" }),
    );
    expect(onDownloadAgain).toHaveBeenCalledWith(completedJob);
  });
});
