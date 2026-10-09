import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { WorkspaceToolbar } from "@/app/WorkspaceToolbar";
import type { JobCounts } from "@/app/job-workspace-model";

const counts: JobCounts = {
  active: 5,
  queued: 2,
  pausable: 4,
  paused: 1,
  done: 3,
  recovered: 0,
};

describe("WorkspaceToolbar", () => {
  it("marks only the active filter as pressed", () => {
    render(
      <WorkspaceToolbar
        filter="active"
        counts={counts}
        onFilterChange={vi.fn()}
        onPauseAll={vi.fn()}
        onResumePaused={vi.fn()}
        onClearHistory={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Active (5)" }).dataset.pressed,
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: "All (8)" }).dataset.pressed,
    ).toBeUndefined();
  });

  it("reports the newly selected filter", async () => {
    const onFilterChange = vi.fn();
    render(
      <WorkspaceToolbar
        filter="all"
        counts={counts}
        onFilterChange={onFilterChange}
        onPauseAll={vi.fn()}
        onResumePaused={vi.fn()}
        onClearHistory={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Finished (3)" }));

    expect(onFilterChange).toHaveBeenCalledWith("finished");
  });

  it("keeps a filter selected when it is pressed again", async () => {
    const onFilterChange = vi.fn();
    render(
      <WorkspaceToolbar
        filter="active"
        counts={counts}
        onFilterChange={onFilterChange}
        onPauseAll={vi.fn()}
        onResumePaused={vi.fn()}
        onClearHistory={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Active (5)" }));

    expect(onFilterChange).not.toHaveBeenCalled();
  });

  it("hides bulk actions that do not apply", () => {
    render(
      <WorkspaceToolbar
        filter="all"
        counts={{ ...counts, pausable: 0, paused: 0 }}
        onFilterChange={vi.fn()}
        onPauseAll={vi.fn()}
        onResumePaused={vi.fn()}
        onClearHistory={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "Pause all" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Resume paused" })).toBeNull();
  });

  it("asks to clear history without clearing it directly", async () => {
    const onClearHistory = vi.fn();
    render(
      <WorkspaceToolbar
        filter="all"
        counts={counts}
        onFilterChange={vi.fn()}
        onPauseAll={vi.fn()}
        onResumePaused={vi.fn()}
        onClearHistory={onClearHistory}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Clear history" }),
    );

    expect(onClearHistory).toHaveBeenCalledOnce();
  });
});
