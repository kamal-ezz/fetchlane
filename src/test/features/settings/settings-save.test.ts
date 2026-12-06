import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  saveSettings,
  type SaveResult,
} from "@/features/settings/settings-save";
import { api } from "@/lib/api";
import type { StorageCheck } from "@/lib/types";
import { settings } from "@/stores/settings";

const original = settings.getState();

function view() {
  return {
    setStatus: vi.fn(),
    setOutputDirError: vi.fn(),
    setSettingsError: vi.fn(),
  };
}

beforeEach(() => {
  settings.replace({ ...original, outputDir: "/tmp/downloads" });
});
afterEach(() => settings.replace(original));

describe("saveSettings", () => {
  it("saves nothing when the draft matches what is saved", async () => {
    const ui = view();
    const result = await saveSettings(
      settings.getState(),
      { previous: undefined, superseded: () => false },
      ui,
    );
    expect(result).toBe("saved");
    expect(ui.setStatus).toHaveBeenCalledWith("idle");
    expect(api.preferencesSave).not.toHaveBeenCalled();
  });

  it("waits for the earlier save and yields to a newer edit", async () => {
    let finishPrevious!: (result: SaveResult) => void;
    const previous = new Promise<SaveResult>((resolve) => {
      finishPrevious = resolve;
    });
    let newerEdit = false;
    const ui = view();
    const pending = saveSettings(
      { ...settings.getState(), maxConcurrent: 4 },
      { previous, superseded: () => newerEdit },
      ui,
    );
    newerEdit = true;
    finishPrevious("saved");
    expect(await pending).toBe("superseded");
    expect(api.preferencesSave).not.toHaveBeenCalled();
    expect(ui.setStatus).not.toHaveBeenCalled();
  });

  it("refuses a download folder the storage check rejects", async () => {
    vi.mocked(api.storageCheck).mockResolvedValueOnce({
      status: "error",
      message: "This folder cannot be written to.",
    } as StorageCheck);
    const ui = view();
    const result = await saveSettings(
      { ...settings.getState(), outputDir: "/read-only" },
      { previous: undefined, superseded: () => false },
      ui,
    );
    expect(result).toBe("failed");
    expect(ui.setOutputDirError).toHaveBeenCalledWith(
      "This folder cannot be written to.",
    );
    expect(api.preferencesSave).not.toHaveBeenCalled();
    expect(settings.getState().outputDir).toBe("/tmp/downloads");
  });

  it("reports a failed save unless a newer edit replaced it", async () => {
    vi.mocked(api.preferencesSave).mockRejectedValueOnce(
      new Error("disk full"),
    );
    const ui = view();
    const result = await saveSettings(
      { ...settings.getState(), maxConcurrent: 4 },
      { previous: undefined, superseded: () => false },
      ui,
    );
    expect(result).toBe("failed");
    expect(ui.setSettingsError).toHaveBeenCalledWith("disk full");
    expect(ui.setStatus).toHaveBeenLastCalledWith("idle");
  });
});
