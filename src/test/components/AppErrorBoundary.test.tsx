// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import AppErrorBoundary from "@/components/AppErrorBoundary";

function BrokenView(): never {
  throw new Error("render exploded");
}

describe("AppErrorBoundary", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows recovery UI and copies diagnostics", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    render(
      <AppErrorBoundary>
        <BrokenView />
      </AppErrorBoundary>,
    );

    expect(screen.getByRole("alert").textContent).toContain(
      "Fetchlane needs to restart",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Copy diagnostics" }),
    );
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    expect(writeText.mock.calls[0][0]).toContain("render exploded");
    expect(screen.getByRole("status").textContent).toContain("copied");
  });
});
