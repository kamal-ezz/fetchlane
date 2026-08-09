import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { purgeStaleCookieDirectories } from "../services/ytdlp";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("yt-dlp cookie cleanup", () => {
  it("removes only stale Fetchlane cookie directories", () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "fetchlane-cleanup-test-"),
    );
    temporaryDirectories.push(root);
    const stale = path.join(root, "fetchlane-cookies-stale");
    const unrelated = path.join(root, "other-app-data");
    fs.mkdirSync(stale);
    fs.mkdirSync(unrelated);
    fs.writeFileSync(path.join(stale, "cookies.txt"), "secret");

    purgeStaleCookieDirectories(root);

    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(unrelated)).toBe(true);
  });
});
