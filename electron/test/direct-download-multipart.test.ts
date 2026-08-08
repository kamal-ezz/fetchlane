import { describe, expect, it } from "vitest";
import {
  areValidDownloadParts,
  createDownloadParts,
} from "../services/direct-download-multipart";

describe("direct multipart planning", () => {
  it("creates balanced, contiguous parts without exceeding the request", () => {
    const totalBytes = 10 * 1024 * 1024 + 3;
    const parts = createDownloadParts(totalBytes, 4);

    expect(parts).toHaveLength(4);
    expect(parts[0]?.start).toBe(0);
    expect(parts.at(-1)?.end).toBe(totalBytes - 1);
    expect(
      Math.max(...parts.map((part) => part.end - part.start + 1)) -
        Math.min(...parts.map((part) => part.end - part.start + 1)),
    ).toBeLessThanOrEqual(1);
    expect(areValidDownloadParts(parts, totalBytes)).toBe(true);
  });

  it("uses a single connection for files smaller than one useful part", () => {
    expect(createDownloadParts(2 * 1024 * 1024 - 1, 16)).toEqual([]);
  });

  it.each([
    [
      "a gap",
      [
        { index: 0, start: 0, end: 4, downloaded: 0 },
        { index: 1, start: 6, end: 9, downloaded: 0 },
      ],
    ],
    [
      "an overlap",
      [
        { index: 0, start: 0, end: 5, downloaded: 0 },
        { index: 1, start: 5, end: 9, downloaded: 0 },
      ],
    ],
    [
      "excess progress",
      [
        { index: 0, start: 0, end: 4, downloaded: 6 },
        { index: 1, start: 5, end: 9, downloaded: 0 },
      ],
    ],
  ])("rejects a checkpoint containing %s", (_name, parts) => {
    expect(areValidDownloadParts(parts, 10)).toBe(false);
  });
});
