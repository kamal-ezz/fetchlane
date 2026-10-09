import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useHistory } from "@/features/history/use-history";
import type { Job } from "@/lib/types";
import { invalidateHistory } from "@/stores/jobs";
import type { HistoryPage } from "../../../../electron/services/db";

function historyOf(ids: string[]): HistoryPage {
  return {
    jobs: ids.map((id) => ({ id }) as Job),
    total: ids.length,
    matched: ids.length,
  };
}

describe("paged history requests", () => {
  it("ignores an older search response that arrives after a newer one", async () => {
    let resolveOld!: (value: HistoryPage) => void;
    vi.mocked(window.electronAPI.historyPage)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValueOnce({ jobs: [], total: 100, matched: 2 });
    const { result, rerender } = renderHook(({ query }) => useHistory(query), {
      initialProps: { query: "old" },
    });
    rerender({ query: "new" });
    await waitFor(() => expect(result.current.matched).toBe(2));
    await act(async () => resolveOld({ jobs: [], total: 100, matched: 80 }));
    expect(result.current.matched).toBe(2);
  });
  it("moves back to the last page when deletions empty the current page", async () => {
    vi.mocked(window.electronAPI.historyPage)
      .mockResolvedValueOnce({ jobs: [], total: 26, matched: 26 })
      .mockResolvedValueOnce({ jobs: [], total: 25, matched: 25 })
      .mockResolvedValueOnce({ jobs: [], total: 25, matched: 25 });
    const { result } = renderHook(() => useHistory(""));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.setPage(1));
    await waitFor(() => expect(result.current.page).toBe(0));
    await waitFor(() => expect(result.current.total).toBe(25));
  });
  it("keeps the current page on screen while it reloads", async () => {
    let resolveReload!: (value: HistoryPage) => void;
    vi.mocked(window.electronAPI.historyPage)
      .mockResolvedValueOnce(historyOf(["first"]))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveReload = resolve;
          }),
      );
    const { result } = renderHook(() => useHistory(""));
    await waitFor(() =>
      expect(result.current.jobs.map((job) => job.id)).toEqual(["first"]),
    );

    act(() => invalidateHistory());

    expect(result.current.loading).toBe(false);
    expect(result.current.jobs.map((job) => job.id)).toEqual(["first"]);
    await act(async () => resolveReload(historyOf(["second", "first"])));
    expect(result.current.jobs.map((job) => job.id)).toEqual([
      "second",
      "first",
    ]);
  });
  it("searches once typing pauses instead of on every keystroke", async () => {
    const { rerender } = renderHook(({ query }) => useHistory(query), {
      initialProps: { query: "" },
    });
    for (const query of ["c", "ca", "cat"]) rerender({ query });

    await waitFor(() =>
      expect(window.electronAPI.historyPage).toHaveBeenCalledWith("cat", 0, 25),
    );
    expect(
      vi.mocked(window.electronAPI.historyPage).mock.calls.map(([q]) => q),
    ).toEqual(["", "cat"]);
  });
});
