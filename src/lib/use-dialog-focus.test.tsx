// @vitest-environment jsdom

import { useRef, useState } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { useDialogFocus } from "./use-dialog-focus";

function TestDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useDialogFocus(dialogRef, inputRef);
  return (
    <div>
      <div ref={dialogRef} role="dialog" aria-modal="true" tabIndex={-1}>
        <input ref={inputRef} aria-label="First field" />
        <button onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button onClick={() => setOpen(true)}>Open dialog</button>
      {open && <TestDialog onClose={() => setOpen(false)} />}
    </div>
  );
}

describe("useDialogFocus", () => {
  it("moves focus into a dialog and restores its launcher", async () => {
    render(<Harness />);
    const launcher = screen.getByRole("button", { name: "Open dialog" });
    await userEvent.click(launcher);

    const input = screen.getByRole("textbox", { name: "First field" });
    await waitFor(() => expect(document.activeElement).toBe(input));
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(document.activeElement).toBe(launcher);
  });
});
