import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("electron-builder CLI", () => {
  it("starts under the Bun runtime", () => {
    const result = spawnSync("bun", ["run", "electron-builder", "--version"], {
      cwd: process.cwd(),
      encoding: "utf8",
    });

    expect(result.error).toBeUndefined();
    expect(result.stderr).not.toContain("SourceMapConsumer_findMapping");
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
