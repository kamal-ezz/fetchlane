import { describe, expect, it } from "vitest";
import { jsRuntimeArgs, ytdlpEnv } from "../core/js-runtime";

describe("built-in JavaScript runtime", () => {
  it("disables yt-dlp's default Deno runtime and uses Fetchlane's executable as Node.js", () => {
    expect(jsRuntimeArgs()).toEqual([
      "--no-js-runtimes",
      "--js-runtimes",
      `node:${process.execPath}`,
    ]);
  });

  it("sets run-as-Node only in yt-dlp's environment", () => {
    const before = { ...process.env };
    const env = ytdlpEnv();
    expect(env.ELECTRON_RUN_AS_NODE).toBe("1");
    expect(env.PATH).toBe(process.env.PATH);
    expect(process.env).toEqual(before);
  });
});
