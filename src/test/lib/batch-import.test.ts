import { describe, expect, it } from "vitest";
import { analyzeBatchUrls } from "@/lib/batch-import";

describe("analyzeBatchUrls", () => {
  it("accepts unique web URLs and ignores blank lines", () => {
    const result = analyzeBatchUrls(
      "\nhttps://example.com/one\r\nhttp://video.test/two\n",
    );

    expect(result.valid.map((entry) => entry.key)).toEqual([
      "https://example.com/one",
      "http://video.test/two",
    ]);
    expect(result.duplicateCount).toBe(0);
    expect(result.invalidCount).toBe(0);
  });

  it("deduplicates canonical URLs and counts invalid protocols", () => {
    const result = analyzeBatchUrls(
      [
        "https://example.com",
        "https://example.com/",
        "not a url",
        "file:///tmp/video.mp4",
      ].join("\n"),
    );

    expect(result.valid).toHaveLength(1);
    expect(result.duplicateCount).toBe(1);
    expect(result.invalidCount).toBe(2);
  });

  it("creates concise titles from host and path", () => {
    expect(
      analyzeBatchUrls("https://media.example/videos/42?q=ignored").valid[0],
    ).toMatchObject({ summary: "media.example/videos/42" });
  });
});
