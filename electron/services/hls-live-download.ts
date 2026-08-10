import type { ChildProcess } from "node:child_process";
import { rm, stat } from "node:fs/promises";
import * as path from "node:path";
import {
  createDownloadOutputPath,
  publishAvailableOutput,
} from "./direct-download-file";
import { DirectDownloadError } from "./direct-download-error";
import type { HlsDownloadOptions, HlsDownloadResult } from "./hls-download";
import { hlsDownloadHeaders } from "./direct-download-http";
import { spawnInOwnGroup } from "./process-tree";
import type { DirectRequestContext } from "./request-context";

const MAX_FFMPEG_ERROR_CHARS = 64 * 1024;

export async function downloadHlsWithFfmpeg(
  options: HlsDownloadOptions,
  mediaUrl: string,
  requestContext: DirectRequestContext | null,
): Promise<HlsDownloadResult> {
  const outputPath = await createDownloadOutputPath({
    url: options.url,
    sourceFilename: "download.mp4",
    outputDir: options.outputDir,
    title: options.title,
    outputTemplate: options.outputTemplate,
  });
  const temporaryPath = path.join(
    options.outputDir,
    `.${path.basename(outputPath)}.${options.jobId}.live.part`,
  );
  const headers = await hlsDownloadHeaders(mediaUrl, requestContext, undefined);
  const headerBlock = [...headers]
    .map(([name, value]) => `${name}: ${value}`)
    .join("\r\n");
  const args = ["-hide_banner", "-loglevel", "error", "-y"];
  if (headerBlock) args.push("-headers", `${headerBlock}\r\n`);
  args.push(
    "-i",
    mediaUrl,
    "-map",
    "0:v?",
    "-map",
    "0:a?",
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    temporaryPath,
  );
  const process = spawnInOwnGroup("ffmpeg", args, {
    stdio: ["ignore", "ignore", "pipe"],
  });
  options.onProcess(process);
  options.onProgress({
    downloadedBytes: 0,
    totalBytes: null,
    speedBps: null,
    etaSeconds: null,
    percent: 0,
  });
  let stderr = "";
  process.stderr?.on("data", (chunk: Buffer) => {
    stderr = `${stderr}${chunk.toString()}`.slice(-MAX_FFMPEG_ERROR_CHARS);
  });
  const exitCode = await processExit(process);
  options.onProcess(null);
  if (exitCode !== 0) {
    await rm(temporaryPath, { force: true });
    const detail = stderr.trim().split(/\r?\n/).at(-1);
    throw new DirectDownloadError(
      detail
        ? `FFmpeg could not download the HLS stream: ${detail}`
        : "The HLS stream stopped unexpectedly.",
      true,
    );
  }
  const published = await publishAvailableOutput(temporaryPath, outputPath);
  const bytes = (await stat(published)).size;
  return { outputPath: published, downloadedBytes: bytes, totalBytes: bytes };
}

function processExit(process: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      resolve(code);
    };
    process.on("close", finish);
    process.on("error", () => finish(null));
  });
}
