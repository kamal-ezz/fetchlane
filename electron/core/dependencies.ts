import { spawn } from "child_process";
import { findExecutableOnPath, spawnAndCapture } from "./process-utils";
import type {
  DependencyHealth,
  DependencyStatus,
  FfmpegCheckOptions,
  FfmpegPathResolverContext,
  FfmpegSpawner,
  FfmpegVersionCommandResult,
} from "./dependencies.types";

export type {
  DependencyHealth,
  DependencyStatus,
  FfmpegCheckOptions,
  FfmpegPathResolver,
  FfmpegPathResolverContext,
  FfmpegSpawner,
  FfmpegVersionCommandResult,
} from "./dependencies.types";

const DEFAULT_FFMPEG_TIMEOUT_MS = 5_000;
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
    executablePath =
      options.executablePath ??
      (await resolvePath("ffmpeg", { platform, env }));
  } catch (_) {}

  const result = await runFfmpegVersion({
    spawn: options.spawn ?? spawn,
    env,
    timeoutMs: options.timeoutMs,
    executablePath,
  });
  const version = firstLine(result.stdout);

  if (result.timedOut) {
    return health("error", {
      path: executablePath,
      version,
      message: "FFmpeg did not respond before the check timed out.",
      installationGuidance,
      error: "Timed out while running ffmpeg -version.",
    });
  }

  if (result.error?.code === "ENOENT") {
    return health("missing", {
      path: executablePath,
      version: null,
      message: "FFmpeg was not found on PATH.",
      installationGuidance,
      error: result.error.message,
    });
  }

  if (result.error) {
    return health("error", {
      path: executablePath,
      version,
      message: "FFmpeg could not be started.",
      installationGuidance,
      error: result.error.message,
    });
  }

  if (result.exitCode !== 0) {
    const detail =
      result.stderr.trim() ||
      (result.exitCode !== null
        ? `FFmpeg exited with code ${result.exitCode}.`
        : `FFmpeg was terminated with signal ${result.signal}.`);
    return health("error", {
      path: executablePath,
      version,
      message: "FFmpeg did not complete its version check.",
      installationGuidance,
      error: detail.slice(0, 500),
    });
  }

  return health("ready", {
    path: executablePath,
    version,
    message: version ? `FFmpeg is ready: ${version}` : "FFmpeg is ready.",
    installationGuidance,
    error: null,
  });
}

function runFfmpegVersion(
  options: {
    spawn?: FfmpegSpawner;
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
    executablePath?: string | null;
  } = {},
): Promise<FfmpegVersionCommandResult> {
  return spawnAndCapture(options.executablePath ?? "ffmpeg", ["-version"], {
    spawn: options.spawn,
    env: options.env,
    timeoutMs: normalizedTimeout(options.timeoutMs),
    maxBytes: MAX_CAPTURE_BYTES,
  });
}

function resolveExecutableOnPath(
  command: string,
  context: FfmpegPathResolverContext = {
    platform: process.platform,
    env: process.env,
  },
): string | null {
  return findExecutableOnPath(command, context);
}

export function ffmpegInstallationGuidance(
  platform: NodeJS.Platform = process.platform,
): string {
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
  status: DependencyStatus,
  result: Omit<DependencyHealth, "name" | "status">,
): DependencyHealth {
  return { name: "ffmpeg", status, ...result };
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
