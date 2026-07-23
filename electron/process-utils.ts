import { spawn } from "child_process";
import type { ChildProcess, SpawnOptions } from "child_process";
import * as fs from "fs";
import * as path from "path";

export interface ExecutableLookupContext {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

function environmentValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find(
    (candidate) => candidate.toLowerCase() === name.toLowerCase(),
  );
  return key ? env[key] : undefined;
}

function executableExtensions(
  command: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): string[] {
  if (platform !== "win32" || path.extname(command)) return [""];
  const pathExt = environmentValue(env, "PATHEXT") ?? ".COM;.EXE;.BAT;.CMD";
  return pathExt.split(";").filter(Boolean);
}

/** Finds an executable on PATH without invoking a shell. */
export function findExecutableOnPath(
  command: string,
  context: ExecutableLookupContext = {},
): string | null {
  const platform = context.platform ?? process.platform;
  const env = context.env ?? process.env;
  const delimiter = platform === "win32" ? ";" : ":";
  const pathValue = environmentValue(env, "PATH") ?? "";
  const extensions = executableExtensions(command, platform, env);

  for (const segment of pathValue.split(delimiter)) {
    const directory = segment.trim().replace(/^"|"$/g, "") || ".";
    for (const extension of extensions) {
      const candidate = path.join(directory, `${command}${extension.toLowerCase()}`);
      try {
        if (!fs.statSync(candidate).isFile()) continue;
        if (platform !== "win32") {
          fs.accessSync(candidate, fs.constants.X_OK);
        }
        return candidate;
      } catch (_) {
        // Not found or not executable at this candidate — keep searching.
      }
    }
  }
  return null;
}

export type ProcessSpawner = (
  command: string,
  args: string[],
  options: SpawnOptions,
) => ChildProcess;

export interface SpawnAndCaptureOptions {
  /** Kills the process and resolves with `timedOut: true` after this many ms. */
  timeoutMs?: number;
  /** Caps how much stdout/stderr text is retained; defaults to unlimited. */
  maxBytes?: number;
  env?: NodeJS.ProcessEnv;
  spawn?: ProcessSpawner;
}

export interface SpawnAndCaptureResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  error: NodeJS.ErrnoException | null;
}

function toErrnoError(cause: unknown): NodeJS.ErrnoException {
  if (cause instanceof Error) return cause as NodeJS.ErrnoException;
  return new Error(String(cause)) as NodeJS.ErrnoException;
}

/**
 * Spawns a process without a shell and captures its stdout/stderr, optionally
 * capping retained output size and enforcing a timeout. Never rejects — check
 * `result.error`/`result.exitCode`/`result.timedOut` to determine the outcome.
 */
export function spawnAndCapture(
  bin: string,
  args: string[],
  options: SpawnAndCaptureOptions = {},
): Promise<SpawnAndCaptureResult> {
  const spawnCommand = options.spawn ?? spawn;
  const maxBytes = options.maxBytes ?? Infinity;

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timer: NodeJS.Timeout | null = null;
    let settled = false;
    let timedOut = false;

    const append = (current: string, chunk: Buffer | string): string => {
      if (current.length >= maxBytes) return current;
      return (current + chunk.toString()).slice(0, maxBytes);
    };

    const finish = (result: Omit<SpawnAndCaptureResult, "stdout" | "stderr">) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ ...result, stdout, stderr });
    };

    let proc: ChildProcess;
    try {
      proc = spawnCommand(bin, args, {
        env: options.env ?? process.env,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (cause) {
      finish({ exitCode: null, timedOut: false, error: toErrnoError(cause) });
      return;
    }

    proc.stdout?.on("data", (chunk: Buffer | string) => {
      stdout = append(stdout, chunk);
    });
    proc.stderr?.on("data", (chunk: Buffer | string) => {
      stderr = append(stderr, chunk);
    });
    proc.once("error", (cause) => {
      finish({ exitCode: null, timedOut: false, error: toErrnoError(cause) });
    });
    proc.once("close", (exitCode) => {
      finish({ exitCode, timedOut, error: null });
    });

    if (options.timeoutMs !== undefined) {
      timer = setTimeout(() => {
        timedOut = true;
        try {
          proc.kill("SIGTERM");
        } catch (_) {
          // Best-effort: the process may have already exited.
        }
        finish({ exitCode: null, timedOut: true, error: null });
      }, options.timeoutMs);
    }
  });
}
