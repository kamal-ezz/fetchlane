import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import BulkActions from "@/app/BulkActions";
import { describe, expect, it, vi } from "vitest";
import { eligibleForBulkAction, useBulkActions } from "@/app/use-bulk-actions";
import type { Job } from "@/lib/types";
function job(id: string, state: Job["state"]): Job {
  return {
    id,
    state,
    spec: { title: id, url: `https://example.com/${id}` },
  } as Job;
}
describe("bulk actions", () => {
  it("only retries failed jobs and removes finished jobs", () => {
    expect(eligibleForBulkAction(job("a", "cancelled"), "retry")).toBe(false);
    expect(eligibleForBulkAction(job("a", "failed"), "retry")).toBe(true);
    expect(eligibleForBulkAction(job("a", "running"), "remove")).toBe(false);
    expect(eligibleForBulkAction(job("a", "completed"), "cancel")).toBe(false);
  });
  it("keeps failed requests selected, reports partial success, and prevents duplicate submissions", async () => {
    const retry = vi.mocked(window.electronAPI.retry);
    retry
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("disk unavailable"));
    const { result } = renderHook(() =>
      useBulkActions([
        job("a", "failed"),
        job("b", "failed"),
        job("c", "running"),
      ]),
    );
    act(() => result.current.selectAll());
    await act(async () => {
      await Promise.all([
        result.current.run("retry"),
        result.current.run("retry"),
      ]);
    });
    expect(retry.mock.calls.map(([id]) => id)).toEqual(["a", "b"]);
    expect([...result.current.selected]).toEqual(["b", "c"]);
    expect(result.current.message).toContain("1 of 2 downloads updated");
    expect(result.current.message).toContain("disk unavailable");
  });
});

describe("select-all checkbox", () => {
  function Harness({ jobs }: { jobs: Job[] }) {
    const bulk = useBulkActions(jobs);
    return <BulkActions bulk={bulk} />;
  }

  it("selects every shown download, then clears a partial selection", () => {
    const jobs = [job("a", "failed"), job("b", "completed")];
    render(<Harness jobs={jobs} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(
      screen.getByRole("button", { name: "Retry failed (1)" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "2 selected" }));
    expect(screen.getByRole("checkbox", { name: "Select all" })).toBeTruthy();
  });
});
