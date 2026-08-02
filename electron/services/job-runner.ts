import { spawn, type ChildProcess } from "child_process";
import { createLineReader } from "./line-reader";
import { parseProgressLine } from "./download-progress";

const RECENT_STDERR_MAX_LINES = 20;

export interface AttemptResult {
  exitCode: number | null;
  lastStderrLine: string | null;
  recentStderrLines: string[];
}

export interface AttemptOptions {
  binPath: string;
  args: string[];
  onSpawn: (proc: ChildProcess) => void;
  onLine: (line: string) => string | null;
}

export function runYtdlpAttempt({
  binPath,
  args,
  onSpawn,
  onLine,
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

  const proc = spawn(binPath, args, { stdio: ["ignore", "pipe", "pipe"] });
  onSpawn(proc);
  proc.stdout!.on("data", (chunk: Buffer) => stdout.push(chunk));
  proc.stderr!.on("data", (chunk: Buffer) => stderr.push(chunk));

  return new Promise<AttemptResult>((resolve) => {
    const finish = (exitCode: number | null) => {
      stdout.flush();
      stderr.flush();
      resolve({ exitCode, lastStderrLine, recentStderrLines });
    };
    proc.on("close", (code) => finish(code));
    proc.on("error", () => finish(null));
  });
}
