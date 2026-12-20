import { spawn } from "child_process";
import type { ChildProcess, SpawnOptions } from "child_process";

export type ProcessSpawner = (
  command: string,
  args: string[],
  options: SpawnOptions,
) => ChildProcess;

export interface SpawnAndCaptureOptions {
  signal?: AbortSignal;
  terminate?: (proc: ChildProcess, signal: "SIGTERM" | "SIGKILL") => void;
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

export async function spawnAndCapture(
  bin: string,
  args: string[],
  options: SpawnAndCaptureOptions = {},
): Promise<SpawnAndCaptureResult> {
  options.signal?.throwIfAborted();
  const spawnCommand = options.spawn ?? spawn;
  const stopProcess = options.terminate ?? terminate;
  const abort = () => {
    if (settled || timedOut) return;
    if (timer) clearTimeout(timer);
    stop();
  };
  const maxBytes = normalizedMaxBytes(options.maxBytes);
  const timeoutMs = normalizedTimeout(options.timeoutMs);
  const terminationGraceMs = normalizedGracePeriod(options.terminationGraceMs);

  let resolve!: (result: SpawnAndCaptureResult) => void;
  const promise = new Promise<SpawnAndCaptureResult>((done) => {
    resolve = done;
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let remainingBytes = maxBytes;
  // Only one step of the timeout is pending at a time.
  let timer: NodeJS.Timeout | null = null;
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
    options.signal?.removeEventListener("abort", abort);
    if (timer) clearTimeout(timer);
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
    return promise;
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

  // On timeout: SIGTERM, then SIGKILL after the grace period, then give up
  // waiting for "close" if the process still has not exited.
  const after = (ms: number, step: () => void) => {
    if (!settled) timer = setTimeout(step, ms);
  };
  const giveUp = () =>
    finish({ exitCode: null, signal: null, timedOut, error: null });
  const forceKill = () => {
    stopProcess(proc, "SIGKILL");
    after(FORCE_KILL_WAIT_MS, giveUp);
  };
  const stop = () => {
    stopProcess(proc, "SIGTERM");
    after(terminationGraceMs, forceKill);
  };

  if (timeoutMs !== null)
    after(timeoutMs, () => {
      timedOut = true;
      stop();
    });
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) abort();
  return promise;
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
