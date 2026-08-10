import type { ChildProcess } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import * as path from "node:path";
import { createDownloadOutputPath } from "./direct-download-file";
import {
  assembleHlsMedia,
  discardHlsDownload,
  finalizeHlsDownload,
  hlsOutputSize,
  remuxHlsMedia,
  validateHlsDownloadCheckpointPaths,
} from "./hls-download-file";
import {
  createHlsResourcePlan,
  downloadHlsResources,
  type HlsResourcePlan,
} from "./hls-download-resources";
import type {
  HlsDownloadCheckpoint,
  HlsDownloadProgress,
  HlsRequestSession,
} from "./hls-download.types";
import {
  fetchDirectDownload,
  hlsDownloadHeaders,
} from "./direct-download-http";
import {
  createDirectDownloadNetwork,
  type DirectDownloadNetwork,
} from "./direct-download-network";
import { HlsFallbackError, hlsDownloadHttpError } from "./hls-download-error";
import {
  hlsPlaylistFingerprint,
  parseHlsPlaylist,
  type HlsMediaPlaylist,
} from "./hls-playlist";
import {
  openRequestContext,
  type DirectRequestContext,
} from "./request-context";

const MAX_PLAYLIST_BYTES = 5 * 1024 * 1024;
const CHECKPOINT_RESOURCE_INTERVAL = 8;
const CHECKPOINT_TIME_INTERVAL_MS = 500;

export interface HlsDownloadOptions {
  jobId: string;
  url: string;
  outputDir: string;
  title: string | null;
  outputTemplate: string | null;
  connections: number;
  rateLimit: string;
  proxy: string;
  requestContext?: string;
  requestSession?: HlsRequestSession;
  checkpoint: HlsDownloadCheckpoint | null;
  signal: AbortSignal;
  onProcess: (process: ChildProcess | null) => void;
  onCheckpoint: (checkpoint: HlsDownloadCheckpoint) => void;
  onProgress: (progress: HlsDownloadProgress) => void;
}

export interface HlsDownloadResult {
  outputPath: string;
  downloadedBytes: number;
  totalBytes: number;
}

export { discardHlsDownload };
export { HlsFallbackError, isHlsFallbackError } from "./hls-download-error";

export async function runHlsDownload(
  options: HlsDownloadOptions,
): Promise<HlsDownloadResult> {
  const network = await createDirectDownloadNetwork(
    options.rateLimit,
    options.proxy,
  );
  try {
    try {
      return await downloadHls(options, network);
    } catch (error) {
      if (!(error instanceof HlsFallbackError)) throw error;
      const { downloadHlsWithFfmpeg } = await import("./hls-live-download.js");
      return downloadHlsWithFfmpeg(
        options,
        options.url,
        openRequestContext(options.requestContext, options.url),
      );
    }
  } finally {
    await network.close();
  }
}

async function downloadHls(
  options: HlsDownloadOptions,
  network: DirectDownloadNetwork,
): Promise<HlsDownloadResult> {
  if (options.checkpoint) {
    if (options.checkpoint.jobId !== options.jobId) {
      throw new Error("HLS checkpoint job ID mismatch.");
    }
    validateHlsDownloadCheckpointPaths(options.checkpoint);
  }
  if (options.checkpoint?.sourceUrl === options.url) {
    const completedOutput = await finalizedHlsOutput(options.checkpoint);
    if (completedOutput !== null) {
      return {
        outputPath: options.checkpoint.outputPath,
        downloadedBytes: completedOutput,
        totalBytes: completedOutput,
      };
    }
  }
  const requestContext = openRequestContext(
    options.requestContext,
    options.url,
  );
  const playlist = await resolveMediaPlaylist(
    options.url,
    requestContext,
    options.requestSession,
    network,
    options.signal,
  );
  if (playlist.media.live) {
    const { downloadHlsWithFfmpeg } = await import("./hls-live-download.js");
    return downloadHlsWithFfmpeg(options, playlist.url, requestContext);
  }
  const fingerprint = hlsPlaylistFingerprint(playlist.media);
  let checkpoint = options.checkpoint;
  if (
    checkpoint &&
    (checkpoint.sourceUrl !== options.url ||
      checkpoint.mediaUrl !== playlist.url ||
      checkpoint.fingerprint !== fingerprint)
  ) {
    await discardHlsDownload(checkpoint);
    checkpoint = null;
  }
  if (!checkpoint) {
    const outputPath = await createDownloadOutputPath({
      url: options.url,
      sourceFilename: "download.mp4",
      outputDir: options.outputDir,
      title: options.title,
      outputTemplate: options.outputTemplate,
    });
    checkpoint = {
      jobId: options.jobId,
      sourceUrl: options.url,
      mediaUrl: playlist.url,
      outputPath,
      workDir: path.join(
        options.outputDir,
        `.${path.basename(outputPath)}.${options.jobId}.hls`,
      ),
      fingerprint,
      completed: [],
      phase: "downloading",
    };
    options.onCheckpoint(checkpoint);
  }
  let activeCheckpoint = checkpoint;

  const completedOutput = await finalizedHlsOutput(activeCheckpoint);
  if (completedOutput !== null) {
    return {
      outputPath: activeCheckpoint.outputPath,
      downloadedBytes: completedOutput,
      totalBytes: completedOutput,
    };
  }

  await mkdir(activeCheckpoint.workDir, { recursive: true });
  const plan = createHlsResourcePlan(playlist.media, activeCheckpoint.workDir);
  const completed = new Set(activeCheckpoint.completed);
  const remuxedPath = path.join(activeCheckpoint.workDir, "remuxed.mp4");
  if (activeCheckpoint.phase === "downloading") {
    let persistedResources = activeCheckpoint.completed.length;
    let lastCheckpointAt = Date.now();
    const persistCompleted = (force = false) => {
      if (!force && persistedResources === completed.size) return;
      activeCheckpoint = {
        ...activeCheckpoint,
        completed: [...completed],
      };
      options.onCheckpoint(activeCheckpoint);
      persistedResources = completed.size;
      lastCheckpointAt = Date.now();
    };
    try {
      await downloadHlsResources({
        plan,
        completed,
        connections: options.connections,
        network,
        requestContext,
        requestSession: options.requestSession,
        signal: options.signal,
        onCompleted: () => {
          if (
            completed.size - persistedResources >=
              CHECKPOINT_RESOURCE_INTERVAL ||
            Date.now() - lastCheckpointAt >= CHECKPOINT_TIME_INTERVAL_MS
          ) {
            persistCompleted();
          }
        },
        onProgress: options.onProgress,
      });
    } finally {
      persistCompleted(true);
    }
    const inputPath = await assembleHlsMedia(plan, activeCheckpoint.workDir);
    activeCheckpoint = { ...activeCheckpoint, phase: "assembled" };
    options.onCheckpoint(activeCheckpoint);
    await remux(inputPath);
  } else if (activeCheckpoint.phase === "assembled") {
    await remux(path.join(activeCheckpoint.workDir, "assembled.media"));
  } else if (!(await fileExists(remuxedPath))) {
    activeCheckpoint = { ...activeCheckpoint, phase: "assembled" };
    options.onCheckpoint(activeCheckpoint);
    await remux(path.join(activeCheckpoint.workDir, "assembled.media"));
  }
  const outputPath = await finalizeHlsDownload(
    remuxedPath,
    activeCheckpoint,
    (nextCheckpoint) => {
      activeCheckpoint = nextCheckpoint;
      options.onCheckpoint(nextCheckpoint);
    },
  );
  const totalBytes = (await stat(outputPath)).size;
  return { outputPath, downloadedBytes: totalBytes, totalBytes };

  async function remux(inputPath: string): Promise<void> {
    options.onProgress({
      downloadedBytes: await downloadedResourceBytes(plan.resources),
      totalBytes: null,
      speedBps: null,
      etaSeconds: null,
      percent: 100,
      stage: "processing",
    });
    await remuxHlsMedia(inputPath, activeCheckpoint.workDir, options.onProcess);
    activeCheckpoint = { ...activeCheckpoint, phase: "remuxed" };
    options.onCheckpoint(activeCheckpoint);
  }
}

async function resolveMediaPlaylist(
  url: string,
  requestContext: DirectRequestContext | null,
  requestSession: HlsRequestSession | undefined,
  network: DirectDownloadNetwork,
  signal: AbortSignal,
): Promise<{ url: string; text: string; media: HlsMediaPlaylist }> {
  const first = await fetchPlaylist(
    url,
    requestContext,
    requestSession,
    network,
    signal,
  );
  const parsed = parsePlaylist(first.text, first.url);
  if (parsed.kind === "media") {
    return { ...first, media: parsed };
  }
  const selected = await fetchPlaylist(
    parsed.selectedUrl,
    requestContext,
    requestSession,
    network,
    signal,
  );
  const media = parsePlaylist(selected.text, selected.url);
  if (media.kind !== "media") {
    throw new HlsFallbackError(
      "Nested HLS master playlists require FFmpeg capture.",
    );
  }
  return { ...selected, media };
}

function parsePlaylist(text: string, url: string) {
  try {
    return parseHlsPlaylist(text, url);
  } catch (error) {
    throw new HlsFallbackError(
      error instanceof Error ? error.message : "Unsupported HLS playlist.",
    );
  }
}

async function fetchPlaylist(
  url: string,
  requestContext: DirectRequestContext | null,
  requestSession: HlsRequestSession | undefined,
  network: DirectDownloadNetwork,
  signal: AbortSignal,
): Promise<{ url: string; text: string }> {
  const response = await fetchDirectDownload(
    url,
    await hlsDownloadHeaders(url, requestContext, requestSession),
    signal,
    network.dispatcher,
    requestSession,
  );
  if (response.status !== 200) throw await hlsDownloadHttpError(response);
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_PLAYLIST_BYTES) {
        await reader.cancel();
        throw new HlsFallbackError("The HLS playlist is too large.");
      }
      await network.throttle(value.byteLength, signal);
      chunks.push(value);
    }
  }
  try {
    return {
      url: response.url || url,
      text: new TextDecoder("utf-8", { fatal: true }).decode(
        Buffer.concat(chunks, bytes),
      ),
    };
  } catch {
    throw new HlsFallbackError("The HLS playlist is not valid UTF-8.");
  }
}

async function finalizedHlsOutput(
  checkpoint: HlsDownloadCheckpoint,
): Promise<number | null> {
  if (checkpoint.phase !== "remuxed") return null;
  try {
    await stat(path.join(checkpoint.workDir, "remuxed.mp4"));
    return null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return hlsOutputSize(checkpoint);
  }
}

async function downloadedResourceBytes(
  resources: HlsResourcePlan["resources"],
): Promise<number> {
  let bytes = 0;
  for (const resource of resources) bytes += (await stat(resource.path)).size;
  return bytes;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
