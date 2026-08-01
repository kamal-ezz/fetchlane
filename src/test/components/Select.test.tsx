import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { SimpleSelect } from "@/components/ui/select";

describe("SimpleSelect", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      width: 240,
      height: 40,
      top: 0,
      right: 240,
      bottom: 40,
      left: 0,
      toJSON: () => ({}),
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it("opens and reports the selected option", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();

    render(
      <SimpleSelect value="one" onChange={onChange} aria-label="Example">
        <option value="one">One</option>
        <option value="two">Two</option>
      </SimpleSelect>,
    );

    await user.click(screen.getByRole("combobox", { name: "Example" }));
    await user.click(screen.getByRole("option", { name: "Two" }));

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ currentTarget: { value: "two" } }),
    );
  });

  it("places its popup above a modal dialog", async () => {
    const user = userEvent.setup();

    render(
      <Dialog open>
        <DialogContent showCloseButton={false}>
          <SimpleSelect value="one" aria-label="Modal example">
            <option value="one">One</option>
            <option value="two">Two</option>
          </SimpleSelect>
        </DialogContent>
      </Dialog>,
    );

    await user.click(screen.getByRole("combobox", { name: "Modal example" }));

    expect(
      document
        .querySelector('[data-slot="select-positioner"]')
        ?.classList.contains("z-[60]"),
    ).toBe(true);
    expect(screen.getByRole("option", { name: "Two" })).toBeTruthy();
  });
});
