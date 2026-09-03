import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import PlaylistPanel from "@/features/downloads/PlaylistPanel";
import type { ProbeResult } from "@/lib/types";

function playlistWithEntries(count: number): ProbeResult {
  return {
    kind: "playlist",
    title: "Large playlist",
    uploader: null,
    duration: null,
    thumbnail: null,
    formats: [],
    originalUrl: "https://example.com/playlist",
    entries: Array.from({ length: count }, (_, index) => ({
      url: `https://example.com/watch/${index + 1}`,
      title: `Video ${index + 1}`,
      duration: null,
      thumbnail: null,
      uploader: null,
    })),
  };
}

describe("PlaylistPanel", () => {
  it("renders large playlists in bounded pages and resets their scroll position", async () => {
    const user = userEvent.setup();
    render(
      <PlaylistPanel
        playlist={playlistWithEntries(100)}
        outputDir="/tmp"
        busy={false}
        onQueue={vi.fn()}
      />,
    );

    expect(screen.getByText("Video 1")).toBeTruthy();
    expect(screen.queryByText("Video 51")).toBeNull();
    expect(screen.getByText("Page 1 of 2")).toBeTruthy();

    const list = screen.getByRole("group", { name: "Playlist items" });
    list.scrollTop = 400;

    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(screen.getByText("Video 51")).toBeTruthy();
    expect(screen.queryByText("Video 1")).toBeNull();
    expect(screen.getByText("Page 2 of 2")).toBeTruthy();
    expect(list.scrollTop).toBe(0);
  });
});
