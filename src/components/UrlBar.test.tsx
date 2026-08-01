// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import UrlBar from "./UrlBar";
import type { ExtractionResult } from "../lib/types";

const extraction: ExtractionResult = {
  requestedUrl: "https://example.com/video",
  backend: "ytdlp",
  capability: { kind: "supported", reason: null, backend: "ytdlp" },
  probe: null,
  sources: [],
  warnings: [],
};

describe("UrlBar", () => {
  it("accepts a URL requested by desktop clipboard integration", async () => {
    const { rerender } = render(<UrlBar onProbe={() => undefined} />);
    rerender(
      <UrlBar
        onProbe={() => undefined}
        urlRequest={{ url: "https://example.com/copied", id: 1 }}
      />,
    );

    await waitFor(() =>
      expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe(
        "https://example.com/copied",
      ),
    );
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
  });
});
