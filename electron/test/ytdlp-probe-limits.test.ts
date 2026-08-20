import { EventEmitter } from "events";
import type { ChildProcess } from "child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProcessSpawner } from "../core/process-utils";

vi.mock("../core/process-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../core/process-utils")>()),
  findExecutableOnPath: () => "/usr/bin/yt-dlp",
}));

const { YtdlpBin } = await import("../services/ytdlp");

function childProcess(): ChildProcess {
  return Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: vi.fn(() => true),
  }) as unknown as ChildProcess;
}

function probing(respondToProbe: (child: ChildProcess) => void) {
  const children: ChildProcess[] = [];
  const spawn: ProcessSpawner = (_command, args) => {
    const child = childProcess();
    children.push(child);
    queueMicrotask(() => {
      if (args.includes("--version")) {
        child.stdout!.emit("data", Buffer.from("2025.01.01\n"));
        child.emit("close", 0, null);
        return;
      }
      if (args.includes("--list-impersonate-targets")) {
        child.stdout!.emit("data", Buffer.from("Chrome - curl_cffi\n"));
        child.emit("close", 0, null);
        return;
      }
      respondToProbe(child);
    });
    return child;
  };
  return { ytdlp: new YtdlpBin(spawn), children };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("YtdlpBin.probeUrl limits", () => {
  it("rejects when the probe exceeds the output cap", async () => {
    const { ytdlp } = probing((child) => {
      child.stdout!.emit("data", Buffer.alloc(33 * 1024 * 1024, "x"));
      child.emit("close", 0, null);
    });

    await expect(ytdlp.probeUrl("https://example.com/v")).rejects.toThrow(
      /more data than Fetchlane can process/,
    );
  });

  it("terminates and reports a probe that never responds", async () => {
    vi.useFakeTimers();
    const { ytdlp, children } = probing(() => {
      /* never closes */
    });

    const pending = ytdlp.probeUrl("https://example.com/v");
    const assertion = expect(pending).rejects.toThrow(/timed out/);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(children[2].kill).toHaveBeenCalledWith("SIGTERM");
    children[2].emit("close", null, "SIGTERM");

    await assertion;
  });
});
