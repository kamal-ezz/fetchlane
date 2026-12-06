import { access } from "node:fs/promises";
import { spawnAndCapture } from "../core/process-utils";
import { recoverToolInstall, type ToolId, type ToolPaths } from "./tools";
import { YtdlpBin } from "./ytdlp";

export type DependencyId = ToolId;
export interface RuntimeDependencyInfo {
  id: DependencyId;
  name: string;
  // "missing" tools are installed automatically; "error" ones need a repair.
  status: "ready" | "missing" | "error";
  message: string;
  // The raw error behind a problem, for the "Details" disclosure.
  details?: string | null;
  version?: string | null;
}
export interface ToolSetup {
  installing: DependencyId | null;
  // True while a newer yt-dlp replaces a working one.
  updating: boolean;
  receivedBytes: number;
  totalBytes: number | null;
  error: string | null;
  // The yt-dlp version Fetchlane last updated to on its own.
  updatedTo: string | null;
}
export interface RuntimeInfo {
  dependencies: RuntimeDependencyInfo[];
  ready: boolean;
  persistenceError: string | null;
  setup: ToolSetup;
}

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

export async function checkTools(
  ytdlp: YtdlpBin,
  paths: ToolPaths,
): Promise<RuntimeDependencyInfo[]> {
  ytdlp.reset();
  return Promise.all([
    checkInstalledTool("ytDlp", "yt-dlp", paths, () =>
      checkYtdlp(ytdlp, paths),
    ),
    checkInstalledTool("ffmpeg", "FFmpeg", paths, () => checkFfmpeg(paths)),
  ]);
}

async function checkInstalledTool(
  id: ToolId,
  name: string,
  paths: ToolPaths,
  check: () => Promise<RuntimeDependencyInfo>,
): Promise<RuntimeDependencyInfo> {
  try {
    await recoverToolInstall(id, paths);
  } catch (error) {
    return {
      id,
      name,
      status: "error",
      message: `Could not recover the previous ${name} installation.`,
      details: error instanceof Error ? error.message : String(error),
    };
  }
  return check();
}

export async function validateToolInstallation(
  id: ToolId,
  paths: ToolPaths,
): Promise<RuntimeDependencyInfo> {
  const result =
    id === "ytDlp"
      ? await checkYtdlp(new YtdlpBin(paths), paths)
      : await checkFfmpeg(paths);
  if (result.status !== "ready") {
    throw new Error(
      `The downloaded ${result.name} failed its health check. ${result.details ?? result.message}`,
    );
  }
  return result;
}

async function checkYtdlp(
  ytdlp: YtdlpBin,
  paths: ToolPaths,
): Promise<RuntimeDependencyInfo> {
  const base = { id: "ytDlp" as const, name: "yt-dlp" };
  if (!(await exists(paths.ytDlp)))
    return { ...base, status: "missing", message: "yt-dlp is not installed." };
  try {
    const { version } = await ytdlp.ensure();
    return { ...base, status: "ready", message: version, version };
  } catch (error) {
    return {
      ...base,
      status: "error",
      message: "yt-dlp could not start.",
      details: String(error).replace(/^Error:\s*/, ""),
    };
  }
}

async function checkFfmpeg(paths: ToolPaths): Promise<RuntimeDependencyInfo> {
  const base = { id: "ffmpeg" as const, name: "FFmpeg" };
  if (!(await exists(paths.ffmpeg)) || !(await exists(paths.ffprobe)))
    return { ...base, status: "missing", message: "FFmpeg is not installed." };
  const commands = [
    { name: "FFmpeg", executable: paths.ffmpeg },
    { name: "ffprobe", executable: paths.ffprobe },
  ];
  const results = await Promise.all(
    commands.map(({ executable }) =>
      spawnAndCapture(executable, ["-version"], {
        timeoutMs: 10_000,
        maxBytes: 64 * 1024,
      }),
    ),
  );
  for (const [index, result] of results.entries()) {
    const { name } = commands[index]!;
    if (result.timedOut)
      return {
        ...base,
        status: "error",
        message: `${name} did not respond before the check timed out.`,
      };
    if (result.error || result.exitCode !== 0)
      return {
        ...base,
        status: "error",
        message: `${name} could not run.`,
        details:
          result.error?.message ||
          result.stderr.trim().slice(0, 500) ||
          `Exited with code ${result.exitCode}.`,
      };
  }
  const firstLine = results[0]!.stdout.split(/\r?\n/, 1)[0]?.trim() || null;
  const version =
    firstLine?.match(/^ffmpeg version (\S+)/)?.[1] ?? firstLine ?? null;
  return { ...base, status: "ready", message: firstLine ?? "", version };
}
