import { describe, expect, it, vi } from "vitest";
import type { StorageCheck } from "@/lib/types";
import { checkJobStorage } from "@/stores/downloads";

describe("download storage checks", () => {
  it("shares an in-flight check for the same destination and size", async () => {
    const storageCheck = vi.mocked(window.electronAPI.storageCheck);
    let resolveCheck: ((result: StorageCheck) => void) | undefined;
    storageCheck.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCheck = resolve;
        }),
    );
    const outputDir = `/tmp/pending-storage-${Date.now()}`;

    const first = checkJobStorage(outputDir, 1024);
    const second = checkJobStorage(outputDir, 1024);
    expect(storageCheck).toHaveBeenCalledTimes(1);

    const result: StorageCheck = {
      status: "ready",
      directory: outputDir,
      requiredBytes: 1024,
      freeBytes: 2048,
      message: "",
      error: null,
    };
    resolveCheck?.(result);
    await expect(Promise.all([first, second])).resolves.toEqual([
      result,
      result,
    ]);
  });
});
