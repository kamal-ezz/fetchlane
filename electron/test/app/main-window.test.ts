import { describe, expect, it, vi } from "vitest";
import { handleWindowClose } from "../../app/main-window";
import { isVisibleOnAnyWorkArea } from "../../core/window-bounds";

const primary = { x: 0, y: 0, width: 1920, height: 1080 };
const secondary = { x: 1920, y: 0, width: 1920, height: 1080 };

describe("isVisibleOnAnyWorkArea", () => {
  it("accepts a window fully inside a display", () => {
    expect(
      isVisibleOnAnyWorkArea({ x: 100, y: 100, width: 800, height: 600 }, [
        primary,
      ]),
    ).toBe(true);
  });

  it("accepts a window straddling two displays", () => {
    expect(
      isVisibleOnAnyWorkArea({ x: 1800, y: 200, width: 800, height: 600 }, [
        primary,
        secondary,
      ]),
    ).toBe(true);
  });

  it("rejects a window on a display that is no longer connected", () => {
    expect(
      isVisibleOnAnyWorkArea({ x: 2400, y: 200, width: 800, height: 600 }, [
        primary,
      ]),
    ).toBe(false);
  });

  it("rejects a window with only a sliver on screen", () => {
    expect(
      isVisibleOnAnyWorkArea({ x: -760, y: 100, width: 800, height: 600 }, [
        primary,
      ]),
    ).toBe(false);
  });

  it("rejects any window when no display is reported", () => {
    expect(
      isVisibleOnAnyWorkArea({ x: 0, y: 0, width: 800, height: 600 }, []),
    ).toBe(false);
  });
});

describe("window close handling", () => {
  it.each([
    { canClose: true, prevented: 0, requested: 0 },
    { canClose: false, prevented: 1, requested: 1 },
  ])(
    "prevents=$prevented and requests=$requested when canClose is $canClose",
    ({ canClose, prevented, requested }) => {
      const preventDefault = vi.fn();
      const onCloseRequested = vi.fn();

      handleWindowClose(canClose, preventDefault, onCloseRequested);

      expect(preventDefault).toHaveBeenCalledTimes(prevented);
      expect(onCloseRequested).toHaveBeenCalledTimes(requested);
    },
  );
});
