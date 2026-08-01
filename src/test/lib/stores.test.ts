// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { MAX_RECENT_OUTPUT_DIRS, withRecentOutputDir } from "@/lib/stores";

describe("withRecentOutputDir", () => {
  it("puts the folder first without duplicating it", () => {
    expect(withRecentOutputDir(["/a", "/b", "/c"], "/b")).toEqual([
      "/b",
      "/a",
      "/c",
    ]);
  });

  it("ignores blank folders", () => {
    expect(withRecentOutputDir(["/a"], "   ")).toEqual(["/a"]);
  });

  it("caps the list", () => {
    const many = Array.from({ length: 10 }, (_, i) => `/dir-${i}`);
    const next = withRecentOutputDir(many, "/new");
    expect(next).toHaveLength(MAX_RECENT_OUTPUT_DIRS);
    expect(next[0]).toBe("/new");
  });
});
