import { EventEmitter } from "events";
import type { ChildProcess } from "child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProcessSpawner } from "../core/process-utils";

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
  return {
    ytdlp: new YtdlpBin({ dir: "/tools", ytDlp: "/tools/yt-dlp" }, spawn),
    children,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("YtdlpBin.probeUrl limits", () => {
  it("terminates a superseded check without waiting for the timeout", async () => {
    vi.useFakeTimers();
    const { ytdlp, children } = probing(() => {});
    const controller = new AbortController();
    const probe = ytdlp.probeUrl("https://example.com/", {
      signal: controller.signal,
    });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    expect(children[2].kill).toHaveBeenCalledWith("SIGTERM");
    children[2].emit("close", null, "SIGTERM");
    await expect(probe).rejects.toThrow(/abort/i);
    expect(ytdlp.isProbing).toBe(false);
  });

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
    expect(ytdlp.isProbing).toBe(true);
    expect(children[2].kill).toHaveBeenCalledWith("SIGTERM");
    children[2].emit("close", null, "SIGTERM");

    await assertion;
    expect(ytdlp.isProbing).toBe(false);
  });
});

describe("YtdlpBin.probeUrl proxy", () => {
  it("routes the probe through the proxy configured in Settings", async () => {
    let probeArgs: string[] = [];
    const spawn: ProcessSpawner = (_command, args) => {
      const child = childProcess();
      queueMicrotask(() => {
        if (args.includes("--version")) {
          child.stdout!.emit("data", Buffer.from("2025.01.01\n"));
        } else if (args.includes("--list-impersonate-targets")) {
          child.stdout!.emit("data", Buffer.from("Chrome - curl_cffi\n"));
        } else {
          probeArgs = args;
          child.stdout!.emit("data", Buffer.from('{"title":"Clip"}'));
        }
        child.emit("close", 0, null);
      });
      return child;
    };
    const ytdlp = new YtdlpBin(
      { dir: "/tools", ytDlp: "/tools/yt-dlp" },
      spawn,
      (upstream) => `http://${upstream ? "routed" : "direct"}@127.0.0.1:1/`,
      () => "http://proxy.example:8080",
    );

    await ytdlp.probeUrl("https://example.com/v");

    const proxy = probeArgs[probeArgs.indexOf("--proxy") + 1];
    expect(proxy).toBe("http://routed@127.0.0.1:1/");
  });
});
