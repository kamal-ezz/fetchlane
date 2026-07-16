import { spawn } from "child_process";
import type { ChildProcess, SpawnOptions } from "child_process";
import * as fs from "fs";
import * as path from "path";

/** The state of a checked external dependency. */
export type DependencyStatus = "ready" | "missing" | "error";

/** A serializable FFmpeg health result suitable for sending to a renderer. */
export interface DependencyHealth {
  name: "ffmpeg";
  /** `status` is an alias of `phase` for consumers that use status terminology. */
  status: DependencyStatus;
  phase: DependencyStatus;
  /** The first line printed by `ffmpeg -version`, when available. */
  version: string | null;
  /** The executable found on PATH, if it could be resolved. */
  path: string | null;
  /** A short message intended for display in the UI. */
  message: string;
  /** Platform-specific instructions for installing FFmpeg. */
  installationGuidance: string;
  /** A diagnostic suitable for logs or a details view, never an Error object. */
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

/** Dependencies that can be replaced in tests without installing FFmpeg. */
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

/**
 * Checks the `ffmpeg` command available on PATH. This uses child_process.spawn
 * directly--never a shell--so PATH lookup is performed by the operating system.
 */
export async function checkFfmpegDependency(
  options: FfmpegCheckOptions = {},
): Promise<DependencyHealth> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const installationGuidance = ffmpegInstallationGuidance(platform);
  const resolvePath = options.resolvePath ?? resolveExecutableOnPath;

  // Resolution is best effort: spawn is the authoritative PATH check.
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

/** Runs `ffmpeg -version` without a shell and captures its small text output. */
export function runFfmpegVersion(options: {
  spawn?: FfmpegSpawner;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
} = {}): Promise<FfmpegVersionCommandResult> {
  const spawnCommand = options.spawn ?? spawn;
  const timeoutMs = normalizedTimeout(options.timeoutMs);

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timer: NodeJS.Timeout | null = null;
    let settled = false;
    let timedOut = false;

    const finish = (result: Omit<FfmpegVersionCommandResult, "stdout" | "stderr">) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ ...result, stdout, stderr });
    };

    let proc: ChildProcess;
    try {
      proc = spawnCommand("ffmpeg", ["-version"], {
        env: options.env ?? process.env,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (cause) {
      const error = toErrnoError(cause);
      finish({ exitCode: null, timedOut: false, error });
      return;
    }

    proc.stdout?.on("data", (chunk: Buffer | string) => {
      stdout = appendCaptured(stdout, chunk);
    });
    proc.stderr?.on("data", (chunk: Buffer | string) => {
      stderr = appendCaptured(stderr, chunk);
    });
    proc.once("error", (cause) => {
      finish({ exitCode: null, timedOut: false, error: toErrnoError(cause) });
    });
    proc.once("close", (exitCode) => {
      finish({ exitCode, timedOut, error: null });
    });

    timer = setTimeout(() => {
      timedOut = true;
      try {
        proc.kill("SIGTERM");
      } catch (_) {}
      finish({ exitCode: null, timedOut: true, error: null });
    }, timeoutMs);
  });
}

/** Finds an executable in PATH without executing a shell command. */
export function resolveExecutableOnPath(
  command: string,
  context: FfmpegPathResolverContext = {
    platform: process.platform,
    env: process.env,
  },
): string | null {
  const pathValue = environmentValue(context.env, "PATH") ?? "";
  const delimiter = context.platform === "win32" ? ";" : ":";
  const extensions = executableExtensions(command, context.platform, context.env);

  for (const segment of pathValue.split(delimiter)) {
    const directory = segment.trim().replace(/^"|"$/g, "") || ".";
    for (const extension of extensions) {
      const candidate = path.join(directory, `${command}${extension}`);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch (_) {}
    }
  }
  return null;
}

/** Returns concise installation instructions for the given operating system. */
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

function appendCaptured(current: string, chunk: Buffer | string): string {
  if (current.length >= MAX_CAPTURE_BYTES) return current;
  return (current + chunk.toString()).slice(0, MAX_CAPTURE_BYTES);
}

function normalizedTimeout(timeoutMs: number | undefined): number {
  if (!Number.isFinite(timeoutMs) || timeoutMs === undefined) {
    return DEFAULT_FFMPEG_TIMEOUT_MS;
  }
  return Math.max(1, Math.floor(timeoutMs));
}

function toErrnoError(cause: unknown): NodeJS.ErrnoException {
  if (cause instanceof Error) return cause as NodeJS.ErrnoException;
  return new Error(String(cause)) as NodeJS.ErrnoException;
}

function environmentValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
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
