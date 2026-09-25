import { findDeno } from "../core/js-runtime";
import { findExecutableOnPath } from "../core/process-utils";

export interface RuntimeDependencyInfo {
  id: "ytDlp" | "ffmpeg" | "deno";
  name: string;
  path: string | null;
}

export interface RuntimeInfo {
  dependencies: RuntimeDependencyInfo[];
}

export function runtimeInfo(): RuntimeInfo {
  return {
    dependencies: [
      dependency("ytDlp", "yt-dlp + curl_cffi", "yt-dlp"),
      dependency("ffmpeg", "FFmpeg + ffprobe", "ffmpeg"),
      { id: "deno", name: "Deno", path: findDeno() },
    ],
  };
}

function dependency(
  id: RuntimeDependencyInfo["id"],
  name: string,
  command: string,
): RuntimeDependencyInfo {
  return { id, name, path: findExecutableOnPath(command) };
}
