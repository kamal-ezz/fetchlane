import type { ChildProcess, SpawnOptions } from "child_process";

export type DependencyStatus = "ready" | "missing" | "error";

export interface DependencyHealth {
  name: "ffmpeg";
  status: DependencyStatus;
  version: string | null;
  path: string | null;
  message: string;
  installationGuidance: string;
  error: string | null;
}

export interface FfmpegPathResolverContext {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
}

export type FfmpegPathResolver = (
  command: string,
  context: FfmpegPathResolverContext,
) => string | null | Promise<string | null>;

export type FfmpegSpawner = (
  command: string,
  args: string[],
  options: SpawnOptions,
) => ChildProcess;

export interface FfmpegCheckOptions {
  timeoutMs?: number;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  spawn?: FfmpegSpawner;
  resolvePath?: FfmpegPathResolver;
  executablePath?: string | null;
}

export interface FfmpegVersionCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  truncated: boolean;
  error: NodeJS.ErrnoException | null;
}
