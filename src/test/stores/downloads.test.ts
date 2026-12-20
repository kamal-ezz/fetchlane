import { describe, expect, it, vi } from "vitest";
import type { StorageCheck } from "@/lib/types";
import { checkJobStorage, enqueueJobs, queueNotice } from "@/stores/downloads";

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

const spec = {
  url: "https://example.com/video",
  outputDir: "/tmp/queue",
  title: null,
  format: null,
  outputTemplate: null,
  playlistItems: null,
  extraArgs: [],
};
const ready: StorageCheck = {
  status: "ready",
  directory: spec.outputDir,
  requiredBytes: null,
  freeBytes: 2048,
  message: "",
  error: null,
};

it("reports the successful portion if the second batch fails", async () => {
  vi.mocked(window.electronAPI.storageCheck).mockResolvedValueOnce(ready);
  const specs = Array.from({ length: 501 }, (_, i) => ({
    ...spec,
    url: `${spec.url}/${i}`,
  }));
  const enqueue = vi
    .mocked(window.electronAPI.enqueueMany)
    .mockResolvedValueOnce(specs.slice(0, 500).map((s) => s.url))
    .mockRejectedValueOnce(new Error("Database full"));
  await expect(enqueueJobs(specs)).rejects.toThrow(
    /Queued 500 of 501.*Database full/,
  );
  expect(enqueue.mock.calls.map(([batch]) => batch.length)).toEqual([500, 1]);
  expect(queueNotice.getState()).toBeNull();
});

it("keeps the latest queue confirmation when the previous request finishes last", async () => {
  let finish!: (value: StorageCheck) => void;
  vi.mocked(window.electronAPI.storageCheck)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(ready);
  vi.mocked(window.electronAPI.enqueueMany)
    .mockResolvedValueOnce(["a", "b"])
    .mockResolvedValueOnce(["c"]);
  const first = enqueueJobs([{ ...spec, outputDir: "/tmp/first" }]);
  await enqueueJobs([
    { ...spec, outputDir: "/tmp/second" },
    { ...spec, outputDir: "/tmp/second", url: "https://example.com/other" },
  ]);
  finish(ready);
  await first;
  expect(queueNotice.getState()?.added).toBe(2);
  queueNotice.replace(null);
});
