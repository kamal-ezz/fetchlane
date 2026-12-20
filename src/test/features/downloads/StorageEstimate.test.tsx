import { act, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import {
  estimatePlaylist,
  StorageWarning,
} from "@/features/downloads/StorageEstimate";
import { createPlaylistChoice } from "@/features/downloads/playlist-options";
import type { StorageCheck } from "@/lib/types";
import { api } from "@/lib/api";

it("estimates selected entries by folder, leaving unknown sizes out of the total", () => {
  const entry = {
    url: "https://example.com/video",
    title: null,
    thumbnail: null,
    duration: null,
    uploader: null,
  };
  const choice = createPlaylistChoice({ quality: "1080", type: "mp4" });
  const estimate = estimatePlaylist(
    [
      { ...entry, sizeBytes: 100 },
      { ...entry, duration: 10 },
      entry,
      { ...entry, sizeBytes: 999 },
    ],
    (index) => ({
      ...choice,
      selected: index !== 3,
      outputDir: index === 1 ? "/other" : "",
    }),
    "/videos",
  );
  expect(estimate).toMatchObject({
    bytes: 6250100,
    unknown: 1,
    approximate: true,
  });
  expect([...estimate.folders]).toEqual([
    ["/videos", 100],
    ["/other", 6250000],
  ]);
});

it("ignores a low-space response for the previous destination", async () => {
  const result: StorageCheck = {
    status: "warning",
    directory: "/old",
    message: "old warning",
    error: "low-space",
    requiredBytes: 20,
    freeBytes: 21,
  };
  let finish!: (value: StorageCheck) => void;
  vi.mocked(api.storageCheck)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({
      ...result,
      directory: "/new",
      message: "new warning",
    });
  const view = render(<StorageWarning folders={new Map([["/old", 20]])} />);
  await waitFor(() =>
    expect(api.storageCheck).toHaveBeenCalledWith("/old", 20),
  );
  view.rerender(<StorageWarning folders={new Map([["/new", 20]])} />);
  await screen.findByText("new warning");
  await act(async () => finish(result));
  expect(screen.queryByText("old warning")).toBeNull();
  expect(screen.getByText("new warning")).toBeTruthy();
});
