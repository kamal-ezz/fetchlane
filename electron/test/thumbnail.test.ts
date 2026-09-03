import { describe, expect, it, vi } from "vitest";
import { ThumbnailLoader } from "../services/thumbnail";

describe("ThumbnailLoader", () => {
  it("deduplicates URLs and limits concurrent requests", async () => {
    const completions = new Map<string, (value: string) => void>();
    const fetchThumbnail = vi.fn(
      (url: string) =>
        new Promise<string>((resolve) => completions.set(url, resolve)),
    );
    const loader = new ThumbnailLoader(fetchThumbnail, 2, 4, 2);

    const first = loader.load("one");
    expect(loader.load("one")).toBe(first);
    const second = loader.load("two");
    const third = loader.load("three");
    expect(fetchThumbnail.mock.calls.map(([url]) => url)).toEqual([
      "one",
      "two",
    ]);

    completions.get("one")?.("data:one");
    await first;
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(fetchThumbnail).toHaveBeenCalledTimes(3);
    completions.get("two")?.("data:two");
    completions.get("three")?.("data:three");
    await Promise.all([second, third]);
  });

  it("rejects excess queued work", async () => {
    const loader = new ThumbnailLoader(
      () => new Promise<string>(() => {}),
      1,
      1,
      1,
    );

    void loader.load("active");
    void loader.load("queued");
    await expect(loader.load("rejected")).rejects.toThrow(
      "Thumbnail queue is full",
    );
  });

  it("evicts cached thumbnails when their combined size exceeds the limit", async () => {
    const fetchThumbnail = vi.fn((url: string) =>
      Promise.resolve(`data:${url.repeat(8)}`),
    );
    const loader = new ThumbnailLoader(fetchThumbnail, 1, 4, 10, 20);

    await loader.load("one");
    await loader.load("two");
    await loader.load("one");

    expect(fetchThumbnail).toHaveBeenCalledTimes(3);
  });
});
