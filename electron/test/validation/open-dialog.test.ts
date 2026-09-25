import { describe, expect, it } from "vitest";
import { sanitizeOpenDialogOptions } from "../../ipc/register";

describe("open dialog validation", () => {
  it("allows directory selection with directory creation", () => {
    expect(
      sanitizeOpenDialogOptions({
        defaultPath: "/tmp/downloads",
        properties: ["openDirectory", "createDirectory"],
      }),
    ).toMatchObject({
      defaultPath: "/tmp/downloads",
      properties: ["openDirectory", "createDirectory"],
    });
  });

  it("rejects file-selection properties", () => {
    expect(() =>
      sanitizeOpenDialogOptions({ properties: ["openFile"] }),
    ).toThrow("Only directory selection is supported");
  });
});
