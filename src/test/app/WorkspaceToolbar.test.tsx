import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { HistoryToolbar, QueueToolbar } from "@/app/WorkspaceToolbar";
import type { JobCounts } from "@/app/job-workspace-model";

const counts: JobCounts = {
  active: 5,
  running: 2,
  queued: 2,
  pausable: 4,
  paused: 1,
  done: 3,
  completed: 2,
  failed: 1,
  cancelled: 0,
  recovered: 0,
};

describe("QueueToolbar", () => {
  it("marks only the active filter as pressed", () => {
    render(
      <QueueToolbar
        filter="queued"
        counts={counts}
        onFilterChange={vi.fn()}
        onPauseAll={vi.fn()}
        onResumePaused={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Queued (2)" }).dataset.pressed,
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: "All (5)" }).dataset.pressed,
    ).toBeUndefined();
  });

  it("reports the newly selected filter", async () => {
    const onFilterChange = vi.fn();
    render(
      <QueueToolbar
        filter="all"
        counts={counts}
        onFilterChange={onFilterChange}
        onPauseAll={vi.fn()}
        onResumePaused={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Paused (1)" }));

    expect(onFilterChange).toHaveBeenCalledWith("paused");
  });

  it("keeps a filter selected when it is pressed again", async () => {
    const onFilterChange = vi.fn();
    render(
      <QueueToolbar
        filter="running"
        counts={counts}
        onFilterChange={onFilterChange}
        onPauseAll={vi.fn()}
        onResumePaused={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Running (2)" }));

    expect(onFilterChange).not.toHaveBeenCalled();
  });

  it("hides bulk actions that do not apply", () => {
    render(
      <QueueToolbar
        filter="all"
        counts={{ ...counts, pausable: 0, paused: 0 }}
        onFilterChange={vi.fn()}
        onPauseAll={vi.fn()}
        onResumePaused={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "Pause all" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Resume paused" })).toBeNull();
  });
});

describe("HistoryToolbar", () => {
  it("asks to clear history without clearing it directly", async () => {
    const onClearHistory = vi.fn();
    render(
      <HistoryToolbar
        filter="all"
        counts={counts}
        onFilterChange={vi.fn()}
        onClearHistory={onClearHistory}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Clear history" }),
    );

    expect(onClearHistory).toHaveBeenCalledOnce();
  });
});
