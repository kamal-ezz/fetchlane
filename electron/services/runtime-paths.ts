import * as fs from "node:fs";
import * as path from "node:path";
import { findExecutableOnPath } from "../core/process-utils";

export interface RuntimePaths {
  ytDlp: string | null;
  ffmpegDirectory: string | null;
  deno: string | null;
}

export interface RuntimeDependencyInfo {
  id: "ytDlp" | "ffmpeg" | "deno";
  name: string;
  version: string | null;
  source: "bundled" | "system" | "missing";
}

export interface RuntimeInfo {
  platform: string;
  dependencies: RuntimeDependencyInfo[];
}

export function runtimeInfo(resourcesPath: string): RuntimeInfo {
  const paths = bundledRuntimePaths(resourcesPath);
  const manifest = readManifest(
    path.join(resourcesPath, "runtimes", "manifest.json"),
  );
  return {
    platform: manifest?.platform ?? `${process.platform}-${process.arch}`,
    dependencies: [
      dependency(
        "ytDlp",
        "yt-dlp + curl_cffi",
        paths.ytDlp,
        "yt-dlp",
        manifest,
      ),
      dependency(
        "ffmpeg",
        "FFmpeg + ffprobe",
        paths.ffmpegDirectory,
        "ffmpeg",
        manifest,
      ),
      dependency("deno", "Deno", paths.deno, "deno", manifest),
    ],
  };
}

export function bundledRuntimePaths(resourcesPath: string): RuntimePaths {
  const root = path.join(resourcesPath, "runtimes");
  return {
    ytDlp: executable(path.join(root, "yt-dlp")),
    ffmpegDirectory: executable(path.join(root, "ffmpeg", "bin", "ffmpeg"))
      ? path.join(root, "ffmpeg", "bin")
      : null,
    deno: executable(path.join(root, "deno", "deno")),
  };
}

function executable(candidate: string): string | null {
  try {
    fs.accessSync(candidate, fs.constants.X_OK);
    return candidate;
  } catch {
    return null;
  }
}

interface RuntimeManifest {
  platform: string;
  dependencies: Record<string, { version: string }>;
}

function readManifest(file: string): RuntimeManifest | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as RuntimeManifest;
  } catch {
    return null;
  }
}

function dependency(
  id: RuntimeDependencyInfo["id"],
  name: string,
  bundledPath: string | null,
  systemCommand: string,
  manifest: RuntimeManifest | null,
): RuntimeDependencyInfo {
  return {
    id,
    name,
    version: bundledPath ? (manifest?.dependencies[id]?.version ?? null) : null,
    source: bundledPath
      ? "bundled"
      : findExecutableOnPath(systemCommand)
        ? "system"
        : "missing",
  };
}
