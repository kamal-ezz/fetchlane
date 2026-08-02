import { spawn } from "child_process";
import type { ChildProcess, SpawnOptions } from "child_process";
import * as fs from "fs";
import * as path from "path";

export interface ExecutableLookupContext {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

function environmentValue(
  env: NodeJS.ProcessEnv,
  name: string,
): string | undefined {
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
      const candidate = path.join(
        directory,
        `${command}${extension.toLowerCase()}`,
      );
      try {
        if (!fs.statSync(candidate).isFile()) continue;
        if (platform !== "win32") {
          fs.accessSync(candidate, fs.constants.X_OK);
        }
        return candidate;
      } catch (_) {}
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
  timeoutMs?: number;
  terminationGraceMs?: number;
  maxBytes?: number;
  env?: NodeJS.ProcessEnv;
  spawn?: ProcessSpawner;
}

export interface SpawnAndCaptureResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  truncated: boolean;
  error: NodeJS.ErrnoException | null;
}

const DEFAULT_TERMINATION_GRACE_MS = 1_000;
const FORCE_KILL_WAIT_MS = 250;

function toErrnoError(cause: unknown): NodeJS.ErrnoException {
  if (cause instanceof Error) return cause as NodeJS.ErrnoException;
  return new Error(String(cause)) as NodeJS.ErrnoException;
}

export function spawnAndCapture(
  bin: string,
  args: string[],
  options: SpawnAndCaptureOptions = {},
): Promise<SpawnAndCaptureResult> {
  const spawnCommand = options.spawn ?? spawn;
  const maxBytes = normalizedMaxBytes(options.maxBytes);
  const timeoutMs = normalizedTimeout(options.timeoutMs);
  const terminationGraceMs = normalizedGracePeriod(options.terminationGraceMs);

  return new Promise((resolve) => {
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let remainingBytes = maxBytes;
    let timeoutTimer: NodeJS.Timeout | null = null;
    let forceKillTimer: NodeJS.Timeout | null = null;
    let forceKillWaitTimer: NodeJS.Timeout | null = null;
    let settled = false;
    let timedOut = false;
    let truncated = false;

    const capture = (target: Buffer[], chunk: Buffer | string) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const capturedBytes = Math.min(bytes.byteLength, remainingBytes);
      if (capturedBytes > 0) target.push(bytes.subarray(0, capturedBytes));
      if (capturedBytes < bytes.byteLength) truncated = true;
      remainingBytes -= capturedBytes;
    };

    const finish = (
      result: Omit<SpawnAndCaptureResult, "stdout" | "stderr" | "truncated">,
    ) => {
      if (settled) return;
      settled = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (forceKillTimer) clearTimeout(forceKillTimer);
      if (forceKillWaitTimer) clearTimeout(forceKillWaitTimer);
      resolve({
        ...result,
        stdout: decodeCapturedOutput(stdout),
        stderr: decodeCapturedOutput(stderr),
        truncated,
      });
    };

    let proc: ChildProcess;
    try {
      proc = spawnCommand(bin, args, {
        env: options.env ?? process.env,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (cause) {
      finish({
        exitCode: null,
        signal: null,
        timedOut: false,
        error: toErrnoError(cause),
      });
      return;
    }

    proc.stdout?.on("data", (chunk: Buffer | string) => {
      capture(stdout, chunk);
    });
    proc.stderr?.on("data", (chunk: Buffer | string) => {
      capture(stderr, chunk);
    });
    proc.once("error", (cause) => {
      finish({
        exitCode: null,
        signal: null,
        timedOut,
        error: toErrnoError(cause),
      });
    });
    proc.once("close", (exitCode, signal) => {
      finish({ exitCode, signal, timedOut, error: null });
    });

    if (timeoutMs !== null) {
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        terminate(proc, "SIGTERM");
        if (settled) return;
        forceKillTimer = setTimeout(() => {
          terminate(proc, "SIGKILL");
          if (settled) return;
          forceKillWaitTimer = setTimeout(() => {
            finish({
              exitCode: null,
              signal: null,
              timedOut: true,
              error: null,
            });
          }, FORCE_KILL_WAIT_MS);
        }, terminationGraceMs);
      }, timeoutMs);
    }
  });
}

function terminate(proc: ChildProcess, signal: NodeJS.Signals): void {
  try {
    proc.kill(signal);
  } catch (_) {}
}

function decodeCapturedOutput(chunks: Buffer[]): string {
  return Buffer.concat(chunks)
    .toString("utf8")
    .replace(/\uFFFD$/, "");
}

function normalizedMaxBytes(value: number | undefined): number {
  if (value === undefined) return Infinity;
  if (!Number.isFinite(value) || value < 0) return Infinity;
  return Math.floor(value);
}

function normalizedTimeout(value: number | undefined): number | null {
  if (!Number.isFinite(value) || value === undefined || value <= 0) return null;
  return Math.floor(value);
}

function normalizedGracePeriod(value: number | undefined): number {
  if (!Number.isFinite(value) || value === undefined || value < 0) {
    return DEFAULT_TERMINATION_GRACE_MS;
  }
  return Math.floor(value);
}
