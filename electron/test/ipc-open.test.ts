import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  openPath: vi.fn(async () => ""),
  openExternal: vi.fn(async () => undefined),
}));
vi.mock("electron", () => ({
  app: { getPath: () => "/tmp" },
  clipboard: {},
  dialog: {},
  shell,
}));

const { registerIpcHandlers } = await import("../ipc/register");

type Handler = (event: unknown, ...args: unknown[]) => unknown;
const JOB_ID = "123e4567-e89b-42d3-a456-426614174000";

function handlers(outputFile: string | null) {
  const registered = new Map<string, Handler>();
  registerIpcHandlers(
    { handle: (channel, listener) => registered.set(channel, listener) },
    {
      manager: { outputFile: () => outputFile },
    } as never,
  );
  return (channel: string, ...args: unknown[]) =>
    registered.get(channel)!({}, ...args);
}

function expectOpened(path: string) {
  if (process.platform === "linux") {
    expect(shell.openExternal).toHaveBeenCalledWith(pathToFileURL(path).href);
  } else {
    expect(shell.openPath).toHaveBeenCalledWith(path);
  }
}

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "fetchlane-open-"));
  vi.clearAllMocks();
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

describe("opening paths from the renderer", () => {
  it("opens an existing folder", async () => {
    await expect(handlers(null)("open-folder", directory)).resolves.toBeNull();
    expectOpened(directory);
  });

  it("refuses to open a file through the folder channel", async () => {
    const program = join(directory, "program.sh");
    writeFileSync(program, "#!/bin/sh\n");

    await expect(handlers(null)("open-folder", program)).resolves.toBe(
      "This folder no longer exists.",
    );
    expect(shell.openPath).not.toHaveBeenCalled();
    expect(shell.openExternal).not.toHaveBeenCalled();
  });

  it("opens only the file the manager recorded for a job", async () => {
    const video = join(directory, "clip [1] #.mp4");
    writeFileSync(video, "");
    await expect(
      handlers(video)("open-job-output", JOB_ID),
    ).resolves.toBeNull();
    expectOpened(video);

    vi.clearAllMocks();
    await expect(
      handlers(join(directory, "missing.mp4"))("open-job-output", JOB_ID),
    ).resolves.toBe("This downloaded file no longer exists.");
    await expect(handlers(null)("open-job-output", JOB_ID)).resolves.toBe(
      "This download has no file to open yet.",
    );
    await expect(handlers(video)("open-job-output", "/bin/sh")).rejects.toThrow(
      "not a valid job id",
    );
    expect(shell.openPath).not.toHaveBeenCalled();
    expect(shell.openExternal).not.toHaveBeenCalled();
  });
});
