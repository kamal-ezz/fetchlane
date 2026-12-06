import type { ChildProcess } from "child_process";
import { createLineReader } from "./line-reader";
import { parseProgressLine } from "./download-progress";
import { spawnInOwnGroup } from "./process-tree";
import { ytdlpEnv } from "../core/js-runtime";

const RECENT_STDERR_MAX_LINES = 20;
const PIPE_DRAIN_GRACE_MS = 2_000;

export interface AttemptResult {
  exitCode: number | null;
  lastStderrLine: string | null;
  recentStderrLines: string[];
  outputError?: string;
}

export type AttemptSpawner = (command: string, args: string[]) => ChildProcess;

export interface AttemptOptions {
  binPath: string;
  args: string[];
  onSpawn: (proc: ChildProcess) => void;
  onLine: (line: string) => string | null;
  spawn?: AttemptSpawner;
}

const defaultSpawner: AttemptSpawner = (command, args) =>
  spawnInOwnGroup(command, args, {
    stdio: ["ignore", "pipe", "pipe"],
    env: ytdlpEnv(),
  });

export function runYtdlpAttempt({
  binPath,
  args,
  onSpawn,
  onLine,
  spawn = defaultSpawner,
}: AttemptOptions): Promise<AttemptResult> {
  let lastStderrLine: string | null = null;
  const recentStderrLines: string[] = [];

  const handleStderrLine = (line: string): void => {
    const normalized = onLine(line);
    if (!normalized || parseProgressLine(normalized)) return;
    lastStderrLine = normalized;
    recentStderrLines.push(normalized);
    if (recentStderrLines.length > RECENT_STDERR_MAX_LINES) {
      recentStderrLines.splice(
        0,
        recentStderrLines.length - RECENT_STDERR_MAX_LINES,
      );
    }
  };

  const stdout = createLineReader((line) => {
    onLine(line);
  });
  const stderr = createLineReader(handleStderrLine);

  const proc = spawn(binPath, args);
  onSpawn(proc);
  proc.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
  proc.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));

  let resolve!: (result: AttemptResult) => void;
  const result = new Promise<AttemptResult>((done) => {
    resolve = done;
  });
  let settled = false;
  let drainTimer: NodeJS.Timeout | null = null;

  const finish = (exitCode: number | null) => {
    if (settled) return;
    settled = true;
    if (drainTimer) clearTimeout(drainTimer);
    stdout.flush();
    stderr.flush();
    resolve({ exitCode, lastStderrLine, recentStderrLines });
  };

  proc.on("close", (code) => finish(code));
  proc.on("error", () => finish(null));
  proc.on("exit", (code) => {
    if (settled || drainTimer) return;
    drainTimer = setTimeout(() => finish(code), PIPE_DRAIN_GRACE_MS);
  });
  return result;
}
