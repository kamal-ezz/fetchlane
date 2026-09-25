import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { findDeno, jsRuntimeArgs } from "../core/js-runtime";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function fakeDeno(binDirectory: string): string {
  fs.mkdirSync(binDirectory, { recursive: true });
  const file = path.join(binDirectory, "deno");
  fs.writeFileSync(file, "");
  fs.chmodSync(file, 0o755);
  return file;
}

function tempHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "fetchlane-home-"));
  directories.push(home);
  return home;
}

describe("findDeno", () => {
  it("finds Deno's default install when PATH does not include it", () => {
    const home = tempHome();
    const deno = fakeDeno(path.join(home, ".deno", "bin"));

    expect(
      findDeno({ platform: "linux", env: { PATH: "" }, homeDir: home }),
    ).toBe(deno);
  });

  it("honours DENO_INSTALL", () => {
    const home = tempHome();
    const deno = fakeDeno(path.join(home, "custom", "bin"));

    expect(
      findDeno({
        platform: "linux",
        env: { PATH: "", DENO_INSTALL: path.join(home, "custom") },
        homeDir: home,
      }),
    ).toBe(deno);
  });

  it("returns null when Deno is not installed", () => {
    expect(
      findDeno({ platform: "linux", env: { PATH: "" }, homeDir: tempHome() }),
    ).toBeNull();
  });
});

describe("jsRuntimeArgs", () => {
  it("passes the resolved Deno to yt-dlp", () => {
    expect(jsRuntimeArgs("/home/user/.deno/bin/deno")).toEqual([
      "--js-runtimes",
      "deno:/home/user/.deno/bin/deno",
    ]);
    expect(jsRuntimeArgs(null)).toEqual([]);
  });
});
