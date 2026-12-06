import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import PlaylistPanel from "@/features/downloads/PlaylistPanel";
import type { JobSpec, ProbeResult } from "@/lib/types";
import { settings } from "@/stores/settings";

const originalSettings = settings.getState();

afterEach(() => settings.replace(originalSettings));

async function chooseOption(label: string, option: string) {
  await userEvent.click(screen.getByRole("combobox", { name: label }));
  await userEvent.click(await screen.findByRole("option", { name: option }));
}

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
  it("applies bulk audio settings only to selected items across pages", async () => {
    let queued: JobSpec[] = [];
    render(
      <PlaylistPanel
        playlist={playlistWithEntries(51)}
        outputDir="/tmp"
        busy={false}
        onQueue={(specs) => {
          queued = specs;
        }}
      />,
    );
    await userEvent.click(
      screen.getByRole("checkbox", { name: "Select item 1" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Edit selected items" }),
    );
    await chooseOption("Type for selected items", "MP3");
    expect(
      screen
        .getByRole("combobox", { name: "Quality for selected items" })
        .hasAttribute("disabled"),
    ).toBe(true);
    await userEvent.click(
      screen.getByRole("button", { name: "Apply to selected" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Edit selected items" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(
      within(screen.getByRole("article")).getByText("Audio / MP3"),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(
      screen
        .getByRole("checkbox", { name: "Select item 1" })
        .getAttribute("aria-checked"),
    ).toBe("false");
    await userEvent.click(
      screen.getByRole("checkbox", { name: "Select item 1" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Queue 51 videos" }),
    );

    expect(queued[0]?.extraArgs).toEqual([
      "--merge-output-format",
      "mp4",
      "--recode-video",
      "mp4",
    ]);
    expect(queued[50]).toMatchObject({
      format: "bestaudio/best",
      extraArgs: ["-x", "--audio-format", "mp3"],
    });
  });

  it("keeps quality and file naming effective after closing their editors", async () => {
    let queued: JobSpec[] = [];
    render(
      <PlaylistPanel
        playlist={playlistWithEntries(1)}
        outputDir="/tmp"
        busy={false}
        onQueue={(specs) => {
          queued = specs;
        }}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Edit selected items" }),
    );
    await chooseOption("Type for selected items", "M4A");
    await userEvent.click(
      screen.getByRole("button", { name: "Apply to selected" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Edit selected items" }),
    );
    expect(screen.getByText("Audio / M4A")).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "File naming & subfolder" }),
    );
    await userEvent.click(
      screen.getByRole("checkbox", { name: /Save in a playlist subfolder/ }),
    );
    const folder = screen.getByRole("textbox", { name: "Folder name" });
    await userEvent.clear(folder);
    await userEvent.type(folder, "My collection");
    const template = screen.getByRole("textbox", { name: "File template" });
    await userEvent.clear(template);
    fireEvent.change(template, {
      target: { value: "{index} - %(title)s.%(ext)s" },
    });
    await userEvent.click(
      screen.getByRole("button", { name: "File naming & subfolder" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Queue 1 video" }),
    );

    expect(queued[0]).toMatchObject({
      extraArgs: ["-x", "--audio-format", "m4a"],
      format: "bestaudio/best",
      outputTemplate: "My collection/01 - %(title)s.%(ext)s",
    });
  });

  it("renders large playlists in bounded pages and resets their scroll position", () => {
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

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(screen.getByText("Video 51")).toBeTruthy();
    expect(screen.queryByText("Video 1")).toBeNull();
    expect(screen.getByText("Page 2 of 2")).toBeTruthy();
    expect(list.scrollTop).toBe(0);
  });
});
