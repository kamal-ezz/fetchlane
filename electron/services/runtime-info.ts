import { findDeno } from "../core/js-runtime";
import { findExecutableOnPath, spawnAndCapture } from "../core/process-utils";
import { checkFfmpegDependency } from "../core/dependencies";
import type { YtdlpBin } from "./ytdlp";

export type DependencyId = "ytDlp" | "ffmpeg" | "deno";
export type ExecutablePaths = Partial<Record<DependencyId, string>>;
export interface RuntimeDependencyInfo {
  id: DependencyId;
  name: string;
  path: string | null;
  status: "ready" | "error";
  message: string;
}
export interface RuntimeInfo {
  dependencies: RuntimeDependencyInfo[];
  ready: boolean;
  persistenceError: string | null;
}

export async function checkRuntime(
  ytdlp: YtdlpBin,
  paths: ExecutablePaths,
  persistenceError: string | null,
): Promise<RuntimeInfo> {
  ytdlp.reset();
  const [yt, ffmpeg, deno] = await Promise.all([
    ytdlp.ensure().then(
      (info): RuntimeDependencyInfo => ({
        id: "ytDlp",
        name: "yt-dlp + curl_cffi",
        path: info.path,
        status: "ready",
        message: info.version,
      }),
      (error): RuntimeDependencyInfo => ({
        id: "ytDlp",
        name: "yt-dlp + curl_cffi",
        path: paths.ytDlp ?? findExecutableOnPath("yt-dlp"),
        status: "error",
        message: String(error),
      }),
    ),
    checkFfmpegDependency({
      resolvePath: () => paths.ffmpeg ?? findExecutableOnPath("ffmpeg"),
    }),
    checkDeno(paths.deno ?? findDeno()),
  ]);
  const dependencies: RuntimeDependencyInfo[] = [
    yt,
    {
      id: "ffmpeg",
      name: "FFmpeg",
      path: ffmpeg.path,
      status: ffmpeg.status === "ready" ? "ready" : "error",
      message: `${ffmpeg.message}${ffmpeg.status === "ready" ? "" : ` ${ffmpeg.installationGuidance}`}`,
    },
    deno,
  ];
  return {
    dependencies,
    ready: dependencies.every((item) => item.status === "ready"),
    persistenceError,
  };
}

async function checkDeno(path: string | null): Promise<RuntimeDependencyInfo> {
  const base = { id: "deno" as const, name: "Deno", path };
  if (!path)
    return {
      ...base,
      status: "error",
      message:
        "Install Deno and restart Fetchlane. Deno is needed for YouTube JavaScript challenges.",
    };
  const result = await spawnAndCapture(path, ["--version"], {
    timeoutMs: 5000,
    maxBytes: 64 * 1024,
  });
  return {
    ...base,
    status: result.exitCode === 0 && !result.error ? "ready" : "error",
    message:
      result.exitCode === 0
        ? result.stdout.trim().split("\n")[0]
        : "Deno could not run. Repair its installation, then check again.",
  };
}
