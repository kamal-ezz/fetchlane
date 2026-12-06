import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { unzip } from "../core/unzip";
import { makeZip, type ZipMember } from "./zip-fixture";

let root: string;
let out: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "fetchlane-unzip-"));
  out = path.join(root, "out");
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function extract(members: ZipMember[], only?: string[]) {
  const archive = path.join(root, "archive.zip");
  await writeFile(archive, makeZip(members));
  await unzip(archive, out, { only });
}

describe("unzip", () => {
  it("unpacks stored and deflated files with their folders", async () => {
    const big = "yt-dlp ".repeat(10_000);
    await extract([
      { name: "app/" },
      { name: "app/_internal/lib.so", data: big },
      { name: "app/readme.txt", data: "hello", store: true },
      { name: "app/empty" },
    ]);
    expect(await readFile(path.join(out, "app/_internal/lib.so"), "utf8")).toBe(
      big,
    );
    expect(await readFile(path.join(out, "app/readme.txt"), "utf8")).toBe(
      "hello",
    );
    expect(await readFile(path.join(out, "app/empty"), "utf8")).toBe("");
  });

  it.skipIf(process.platform === "win32")(
    "keeps executable permissions",
    async () => {
      await extract([
        { name: "yt-dlp_linux", data: "#!/bin/sh\n", mode: 0o100755 },
        { name: "data.txt", data: "x", mode: 0o100644 },
      ]);
      expect((await stat(path.join(out, "yt-dlp_linux"))).mode & 0o777).toBe(
        0o755,
      );
      expect((await stat(path.join(out, "data.txt"))).mode & 0o111).toBe(0);
    },
  );

  it("extracts only the requested members", async () => {
    await extract(
      [
        { name: "build/bin/ffmpeg", data: "ffmpeg" },
        { name: "build/bin/ffplay", data: "ffplay" },
      ],
      ["build/bin/ffmpeg"],
    );
    expect(await readdir(path.join(out, "build/bin"))).toEqual(["ffmpeg"]);
    await expect(
      extract([{ name: "other", data: "" }], ["build/bin/ffprobe"]),
    ).rejects.toThrow(/does not contain build\/bin\/ffprobe/);
  });

  it("refuses entries that would land outside the folder", async () => {
    await expect(extract([{ name: "../escaped", data: "x" }])).rejects.toThrow(
      /outside the folder/,
    );
    await expect(
      extract([{ name: "/etc/escaped", data: "x" }]),
    ).rejects.toThrow(/outside the folder/);
    expect(await readdir(root)).toEqual(["archive.zip"]);
  });

  it("refuses symbolic links and non-zip files", async () => {
    await expect(
      extract([{ name: "link", data: "/etc/passwd", mode: 0o120777 }]),
    ).rejects.toThrow(/symbolic link/);
    const archive = path.join(root, "not.zip");
    await writeFile(archive, "plain text");
    await expect(unzip(archive, out)).rejects.toThrow(/not a zip/);
  });
});
