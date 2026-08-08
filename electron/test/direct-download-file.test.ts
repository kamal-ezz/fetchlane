import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  discardDirectDownload,
  filenameFromResponse,
  publishAvailableOutput,
} from "../services/direct-download-file";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => fs.rm(directory, { recursive: true, force: true })),
  );
});

describe("direct download files", () => {
  it("limits Unicode filenames by encoded bytes while preserving the extension", () => {
    const contentDisposition = `attachment; filename="${"🎬".repeat(100)}.mp4"`;

    const filename = filenameFromResponse(
      {
        headers: {
          get: (name) =>
            name === "content-disposition" ? contentDisposition : null,
        },
      },
      "https://cdn.example.com/video",
    );

    expect(Buffer.byteLength(filename)).toBeLessThanOrEqual(240);
    expect(filename.endsWith(".mp4")).toBe(true);
  });

  it("publishes colliding outputs without overwriting either download", async () => {
    const directory = await temporaryDirectory();
    const firstSource = path.join(directory, ".first.part");
    const secondSource = path.join(directory, ".second.part");
    const candidate = path.join(directory, "video.mp4");
    await Promise.all([
      fs.writeFile(firstSource, "first"),
      fs.writeFile(secondSource, "second"),
    ]);

    const outputs = await Promise.all([
      publishAvailableOutput(firstSource, candidate),
      publishAvailableOutput(secondSource, candidate),
    ]);

    expect(new Set(outputs)).toEqual(
      new Set([candidate, path.join(directory, "video (copy 2).mp4")]),
    );
    expect(
      new Set(
        await Promise.all(outputs.map((output) => fs.readFile(output, "utf8"))),
      ),
    ).toEqual(new Set(["first", "second"]));
  });

  it("refuses to delete a temp path that is not bound to its job", async () => {
    await expect(
      discardDirectDownload({
        jobId: "00000000-0000-4000-8000-000000000001",
        url: "https://cdn.example.com/video.mp4",
        tempPath: "/tmp/unrelated-file",
        outputPath: "/tmp/video.mp4",
        etag: null,
        lastModified: null,
        totalBytes: null,
        parts: [],
        phase: "downloading",
      }),
    ).rejects.toThrow("Invalid direct-download checkpoint paths");
  });
});

async function temporaryDirectory(): Promise<string> {
  const directory = await fs.mkdtemp(
    path.join("/tmp", "fetchlane-download-file-test-"),
  );
  temporaryDirectories.push(directory);
  return directory;
}
