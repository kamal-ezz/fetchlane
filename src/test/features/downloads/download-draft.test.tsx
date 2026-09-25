import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import DownloadView from "@/features/downloads/DownloadView";
import { downloadDraft, setDraftProbe } from "@/stores/download-draft";
import type { ExtractionResult } from "@/lib/types";

function probeResult(url: string): ExtractionResult {
  return {
    requestedUrl: url,
    capability: { kind: "supported", reason: null },
    probe: {
      kind: "video",
      title: "Persisted clip",
      uploader: null,
      duration: null,
      thumbnail: null,
      formats: [],
      entries: [],
      originalUrl: url,
    },
    warnings: [],
  };
}

function urlInput(): HTMLInputElement {
  return screen.getByLabelText("Video URL") as HTMLInputElement;
}

function renderDownloadView() {
  return render(
    <DownloadView
      activeDownloadCount={0}
      onOpenBatchImport={() => {}}
      onShowDownloads={() => {}}
    />,
  );
}

afterEach(() => {
  downloadDraft.set({ url: "", probe: null });
});

describe("download draft", () => {
  it("keeps the typed url when the view is unmounted and shown again", async () => {
    const user = userEvent.setup();
    const first = renderDownloadView();

    await user.type(
      screen.getByLabelText("Video URL"),
      "https://example.com/watch",
    );
    expect(downloadDraft.getSnapshot().url).toBe("https://example.com/watch");

    // Switching to Queue unmounts the download view.
    first.unmount();
    renderDownloadView();

    expect(urlInput().value).toBe("https://example.com/watch");
  });

  it("keeps the probe result when the view is unmounted and shown again", async () => {
    setDraftProbe(probeResult("https://example.com/watch"));
    const first = renderDownloadView();
    expect(
      await screen.findByText("Persisted clip", undefined, { timeout: 5_000 }),
    ).toBeTruthy();

    first.unmount();
    renderDownloadView();

    expect(
      await screen.findByText("Persisted clip", undefined, { timeout: 5_000 }),
    ).toBeTruthy();
  });

  it("clearing the probe leaves the url in the bar", async () => {
    downloadDraft.set({
      url: "https://example.com/watch",
      probe: probeResult("https://example.com/watch"),
    });
    renderDownloadView();
    await screen.findByText("Persisted clip", undefined, { timeout: 5_000 });

    act(() => setDraftProbe(null));

    expect(screen.queryByText("Persisted clip")).toBeNull();
    expect(urlInput().value).toBe("https://example.com/watch");
  });
});
