import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
});
