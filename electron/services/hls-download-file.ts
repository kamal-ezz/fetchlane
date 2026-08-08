import type { ChildProcess } from "node:child_process";
import { open, rm, stat } from "node:fs/promises";
import * as path from "node:path";
import { DirectDownloadError } from "./direct-download-error";
import { publishAvailableOutput } from "./direct-download-file";
import type { HlsResourcePlan } from "./hls-download-resources";
import type { HlsDownloadCheckpoint } from "./hls-download.types";
import { spawnInOwnGroup } from "./process-tree";

const COPY_BUFFER_BYTES = 1024 * 1024;
const MAX_FFMPEG_ERROR_CHARS = 64 * 1024;

export async function assembleHlsMedia(
  plan: HlsResourcePlan,
  workDir: string,
): Promise<string> {
  const assembledPath = path.join(workDir, "assembled.media");
  const output = await open(assembledPath, "w");
  let outputPosition = 0;
  let currentMapId: string | null = null;
  try {
    for (const entry of plan.segments) {
      if (entry.map && entry.map.id !== currentMapId) {
        outputPosition = await appendFile(
          entry.map.path,
          output,
          outputPosition,
        );
        currentMapId = entry.map.id;
      }
      outputPosition = await appendFile(
        entry.segment.path,
        output,
        outputPosition,
      );
    }
  } finally {
    await output.close();
  }
  if (outputPosition === 0) {
    throw new DirectDownloadError("The HLS stream contained no media.", false);
  }
  return assembledPath;
}

export async function remuxHlsMedia(
  inputPath: string,
  workDir: string,
  onProcess: (process: ChildProcess | null) => void,
): Promise<string> {
  const remuxedPath = path.join(workDir, "remuxed.mp4");
  const process = spawnInOwnGroup(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      inputPath,
      "-map",
      "0:v?",
      "-map",
      "0:a?",
      "-c",
      "copy",
      "-movflags",
      "+faststart",
      remuxedPath,
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  onProcess(process);
  let stderr = "";
  process.stderr?.on("data", (chunk: Buffer) => {
    stderr = `${stderr}${chunk.toString()}`.slice(-MAX_FFMPEG_ERROR_CHARS);
  });
  const exitCode = await new Promise<number | null>((resolve) => {
    let settled = false;
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      resolve(code);
    };
    process.on("close", finish);
    process.on("error", () => finish(null));
  });
  onProcess(null);
  if (exitCode !== 0) {
    const detail = stderr.trim().split(/\r?\n/).at(-1);
    throw new DirectDownloadError(
      detail
        ? `FFmpeg could not remux the HLS stream: ${detail}`
        : "FFmpeg could not remux the HLS stream.",
      false,
    );
  }
  return remuxedPath;
}

export async function finalizeHlsDownload(
  remuxedPath: string,
  checkpoint: HlsDownloadCheckpoint,
  onCheckpoint: (checkpoint: HlsDownloadCheckpoint) => void,
): Promise<string> {
  const outputPath = await publishAvailableOutput(
    remuxedPath,
    checkpoint.outputPath,
    (selectedPath) => {
      if (selectedPath === checkpoint.outputPath) return;
      checkpoint = { ...checkpoint, outputPath: selectedPath };
      onCheckpoint(checkpoint);
    },
  );
  return outputPath;
}

export async function discardHlsDownload(
  checkpoint: HlsDownloadCheckpoint | null,
): Promise<void> {
  if (!checkpoint) return;
  validateHlsDownloadCheckpointPaths(checkpoint);
  await rm(checkpoint.workDir, { recursive: true, force: true });
}

export function validateHlsDownloadCheckpointPaths(
  checkpoint: HlsDownloadCheckpoint,
): void {
  const outputDir = path.resolve(path.dirname(checkpoint.outputPath));
  const workDir = path.resolve(checkpoint.workDir);
  const workDirName = path.basename(workDir);
  if (
    path.dirname(workDir) !== outputDir ||
    !workDirName.startsWith(".") ||
    !workDirName.endsWith(`.${checkpoint.jobId}.hls`) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      checkpoint.jobId,
    )
  ) {
    throw new Error("Invalid HLS checkpoint work directory.");
  }
}

async function appendFile(
  sourcePath: string,
  output: Awaited<ReturnType<typeof open>>,
  outputPosition: number,
): Promise<number> {
  const source = await open(sourcePath, "r");
  const buffer = Buffer.allocUnsafe(COPY_BUFFER_BYTES);
  let sourcePosition = 0;
  try {
    for (;;) {
      const { bytesRead } = await source.read(
        buffer,
        0,
        buffer.byteLength,
        sourcePosition,
      );
      if (bytesRead === 0) return outputPosition;
      let written = 0;
      while (written < bytesRead) {
        const result = await output.write(
          buffer,
          written,
          bytesRead - written,
          outputPosition,
        );
        if (result.bytesWritten === 0) {
          throw new DirectDownloadError(
            "The destination stopped accepting HLS data.",
            false,
          );
        }
        written += result.bytesWritten;
        outputPosition += result.bytesWritten;
      }
      sourcePosition += bytesRead;
    }
  } finally {
    await source.close();
  }
}

export async function hlsOutputSize(
  checkpoint: HlsDownloadCheckpoint,
): Promise<number | null> {
  try {
    return (await stat(checkpoint.outputPath)).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
