import { spawn } from "child_process";
import type { ChildProcess, SpawnOptions } from "child_process";
import { findExecutableOnPath, spawnAndCapture } from "./process-utils";

export type DependencyStatus = "ready" | "missing" | "error";

export interface DependencyHealth {
  name: "ffmpeg";
  status: DependencyStatus;
  phase: DependencyStatus;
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
}

export interface FfmpegVersionCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  error: NodeJS.ErrnoException | null;
}

export const DEFAULT_FFMPEG_TIMEOUT_MS = 5_000;
const MAX_CAPTURE_BYTES = 64 * 1024;

export async function checkFfmpegDependency(
  options: FfmpegCheckOptions = {},
): Promise<DependencyHealth> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const installationGuidance = ffmpegInstallationGuidance(platform);
  const resolvePath = options.resolvePath ?? resolveExecutableOnPath;

  let executablePath: string | null = null;
  try {
    executablePath = await resolvePath("ffmpeg", { platform, env });
  } catch (_) {}

  const result = await runFfmpegVersion({
    spawn: options.spawn ?? spawn,
    env,
    timeoutMs: options.timeoutMs,
  });
  const version = firstLine(result.stdout);

  if (result.timedOut) {
    return health({
      phase: "error",
      path: executablePath,
      version,
      message: "FFmpeg did not respond before the check timed out.",
      installationGuidance,
      error: "Timed out while running ffmpeg -version.",
    });
  }

  if (result.error?.code === "ENOENT") {
    return health({
      phase: "missing",
      path: executablePath,
      version: null,
      message: "FFmpeg was not found on PATH.",
      installationGuidance,
      error: result.error.message,
    });
  }

  if (result.error) {
    return health({
      phase: "error",
      path: executablePath,
      version,
      message: "FFmpeg could not be started.",
      installationGuidance,
      error: result.error.message,
    });
  }

  if (result.exitCode !== 0) {
    const detail = result.stderr.trim() || `FFmpeg exited with code ${result.exitCode}.`;
    return health({
      phase: "error",
      path: executablePath,
      version,
      message: "FFmpeg did not complete its version check.",
      installationGuidance,
      error: detail.slice(0, 500),
    });
  }

  return health({
    phase: "ready",
    path: executablePath,
    version,
    message: version ? `FFmpeg is ready: ${version}` : "FFmpeg is ready.",
    installationGuidance,
    error: null,
  });
}

export function runFfmpegVersion(options: {
  spawn?: FfmpegSpawner;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
} = {}): Promise<FfmpegVersionCommandResult> {
  return spawnAndCapture("ffmpeg", ["-version"], {
    spawn: options.spawn,
    env: options.env,
    timeoutMs: normalizedTimeout(options.timeoutMs),
    maxBytes: MAX_CAPTURE_BYTES,
  });
}

export function resolveExecutableOnPath(
  command: string,
  context: FfmpegPathResolverContext = {
    platform: process.platform,
    env: process.env,
  },
): string | null {
  return findExecutableOnPath(command, context);
}

export function ffmpegInstallationGuidance(platform: NodeJS.Platform = process.platform): string {
  switch (platform) {
    case "darwin":
      return "Install FFmpeg with Homebrew: brew install ffmpeg.";
    case "win32":
      return "Install FFmpeg from ffmpeg.org, then add its bin folder to PATH.";
    case "linux":
      return "Install FFmpeg with your distribution package manager (for example: apt, dnf, or pacman), then restart Fetchlane.";
    default:
      return "Install FFmpeg from ffmpeg.org and add it to PATH.";
  }
}

function health(
  result: Omit<DependencyHealth, "name" | "status">,
): DependencyHealth {
  return { name: "ffmpeg", status: result.phase, ...result };
}

function firstLine(output: string): string | null {
  const line = output.split(/\r?\n/, 1)[0]?.trim();
  return line || null;
}

function normalizedTimeout(timeoutMs: number | undefined): number {
  if (!Number.isFinite(timeoutMs) || timeoutMs === undefined) {
    return DEFAULT_FFMPEG_TIMEOUT_MS;
  }
  return Math.max(1, Math.floor(timeoutMs));
}

