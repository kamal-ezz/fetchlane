import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import FormatChooser from "@/features/downloads/FormatChooser";
import type { ProbeFormat } from "@/lib/types";

function format(
  patch: Partial<ProbeFormat> & { formatId: string },
): ProbeFormat {
  return {
    ext: "mp4",
    resolution: "1920x1080",
    fps: 30,
    vcodec: "avc1.64",
    acodec: "mp4a.40.2",
    filesize: 1024,
    filesizeApprox: null,
    tbr: null,
    abr: null,
    note: null,
    ...patch,
  };
}

const formats = [
  format({ formatId: "137" }),
  format({ formatId: "248", ext: "webm", vcodec: "vp9" }),
];

function renderChooser(
  overrides: Partial<Parameters<typeof FormatChooser>[0]> = {},
) {
  const props = {
    formats,
    activeFormat: "137",
    recommendedId: "137",
    filter: "all" as const,
    sort: "default" as const,
    ascending: false,
    nativeExtraction: true,
    busy: false,
    onFilterChange: vi.fn(),
    onSortChange: vi.fn(),
    onSelect: vi.fn(),
    onDownload: vi.fn(),
    ...overrides,
  };
  render(<FormatChooser {...props} />);
  return props;
}

describe("FormatChooser", () => {
  it("exposes the formats as a single radio group", () => {
    renderChooser();

    const group = screen.getByRole("radiogroup", { name: "Download format" });
    expect(group).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
  });

  it("marks the active format as checked", () => {
    renderChooser({ activeFormat: "248" });
    const [first, second] = screen.getAllByRole("radio");

    expect(first!.getAttribute("aria-checked")).toBe("false");
    expect(second!.getAttribute("aria-checked")).toBe("true");
  });

  it("reports the chosen format", async () => {
    const props = renderChooser();

    await userEvent.click(screen.getAllByRole("radio")[1]!);

    expect(props.onSelect).toHaveBeenCalledWith("248");
  });

  it("keeps the sort controls out of the radio group", () => {
    renderChooser();

    const group = screen.getByRole("radiogroup", { name: "Download format" });
    expect(group.querySelector("button")).toBeNull();
  });

  it("disables downloading while a queue action is running", () => {
    renderChooser({ busy: true });

    expect(
      screen
        .getByRole("button", { name: "Checking output…" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });
});
