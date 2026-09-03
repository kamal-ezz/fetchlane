import { describe, expect, it, vi } from "vitest";
import { checkJobStorage } from "@/stores/downloads";

describe("download storage checks", () => {
  it("shares an in-flight check for the same destination and size", async () => {
    const storageCheck = vi.mocked(window.electronAPI.storageCheck);
    let resolveCheck: ((result: { status: "ok" }) => void) | undefined;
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

    resolveCheck?.({ status: "ok" });
    await expect(Promise.all([first, second])).resolves.toEqual([
      { status: "ok" },
      { status: "ok" },
    ]);
  });
});
