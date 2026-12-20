import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import UrlBar from "@/features/downloads/UrlBar";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { downloadDraft, setDraftUrl } from "@/stores/download-draft";

const result = {
  requestedUrl: "https://example.com/watch/1",
  capability: { kind: "supported" as const, reason: null },
  warnings: [],
  probe: null,
};

beforeEach(() => {
  setDraftUrl("");
  vi.mocked(api.probeUrl).mockReset().mockResolvedValue(result);
  vi.mocked(api.clipboardReadUrl).mockReset().mockResolvedValue(null);
});
afterEach(() => setDraftUrl(""));

describe("UrlBar", () => {
  it("checks a link pasted into the empty box straight away", async () => {
    render(<UrlBar />);
    fireEvent.paste(screen.getByRole("textbox", { name: "Video URL" }), {
      clipboardData: { getData: () => " https://example.com/watch/1 " },
    });
    await waitFor(() => expect(downloadDraft.getState().probe).toEqual(result));
    expect(api.probeUrl).toHaveBeenCalledWith("https://example.com/watch/1");
  });

  it("leaves pasted text alone when it is not a link", () => {
    render(<UrlBar />);
    fireEvent.paste(screen.getByRole("textbox", { name: "Video URL" }), {
      clipboardData: { getData: () => "just words" },
    });
    expect(api.probeUrl).not.toHaveBeenCalled();
  });

  it("offers a copied link once and checks it on request", async () => {
    vi.mocked(api.clipboardReadUrl).mockResolvedValue(
      "https://example.com/watch/2",
    );
    render(<UrlBar />);
    expect(await screen.findByText("example.com/watch/2")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Check it" }));
    await waitFor(() => expect(downloadDraft.getState().probe).toEqual(result));
    expect(api.probeUrl).toHaveBeenCalledWith("https://example.com/watch/2");

    // Focusing the window again does not offer the same link a second time.
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(screen.queryByRole("button", { name: "Check it" })).toBeNull();
  });

  it("names the button for what it does", () => {
    render(<UrlBar />);
    expect(screen.getByRole("button", { name: "Check link" })).toBeTruthy();
  });

  it("keeps the newer probe result when an older request resolves after remounting", async () => {
    let finishFirst!: (value: typeof result) => void;
    const first = new Promise<typeof result>((resolve) => {
      finishFirst = resolve;
    });
    const newer = { ...result, requestedUrl: "https://example.com/second" };
    vi.mocked(api.probeUrl)
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce(newer);
    const view = render(<UrlBar />);
    fireEvent.paste(screen.getByRole("textbox", { name: "Video URL" }), {
      clipboardData: { getData: () => result.requestedUrl },
    });
    view.unmount();
    render(<UrlBar />);
    fireEvent.change(screen.getByRole("textbox", { name: "Video URL" }), {
      target: { value: newer.requestedUrl },
    });
    fireEvent.click(screen.getByRole("button", { name: "Check link" }));
    await waitFor(() => expect(downloadDraft.getState().probe).toEqual(newer));
    expect(api.cancelProbe).toHaveBeenCalledOnce();
    await act(async () => finishFirst(result));
    expect(downloadDraft.getState().probe).toEqual(newer);
  });
});

describe("errorMessage", () => {
  it("drops Electron's IPC wrapper from main-process errors", () => {
    expect(
      errorMessage(
        new Error(
          "Error invoking remote method 'probe-url': Error: This site needs you to be signed in.",
        ),
      ),
    ).toBe("This site needs you to be signed in.");
  });
});
