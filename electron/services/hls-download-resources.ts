import { createDecipheriv, createHash } from "node:crypto";
import { open, rename, stat, unlink } from "node:fs/promises";
import * as path from "node:path";
import type { DirectDownloadNetwork } from "./direct-download-network";
import {
  fetchDirectDownload,
  hlsDownloadHeaders,
  validateExactRangeResponse,
} from "./direct-download-http";
import { DirectDownloadError } from "./direct-download-error";
import { hlsDownloadHttpError } from "./hls-download-error";
import type { DirectRequestContext } from "./request-context";
import type {
  HlsByteRange,
  HlsKey,
  HlsMap,
  HlsMediaPlaylist,
  HlsSegment,
} from "./hls-playlist";
import type {
  HlsDownloadProgress,
  HlsRequestSession,
} from "./hls-download.types";

export interface HlsResource {
  id: string;
  path: string;
  url: string;
  byteRange: HlsByteRange | null;
  key: HlsKey | null;
  sequence: number;
}

export interface HlsSegmentFile {
  segment: HlsResource;
  map: HlsResource | null;
}

export interface HlsResourcePlan {
  resources: HlsResource[];
  segments: HlsSegmentFile[];
}

interface DownloadResourcesOptions {
  plan: HlsResourcePlan;
  completed: Set<string>;
  connections: number;
  network: DirectDownloadNetwork;
  requestContext: DirectRequestContext | null;
  requestSession?: HlsRequestSession;
  signal: AbortSignal;
  onCompleted: (resourceId: string) => void;
  onProgress: (progress: HlsDownloadProgress) => void;
}

export function createHlsResourcePlan(
  playlist: HlsMediaPlaylist,
  workDir: string,
): HlsResourcePlan {
  const maps = new Map<string, HlsResource>();
  const segments = playlist.segments.map((segment) => {
    const map = segment.map ? resourceForMap(segment.map, workDir, maps) : null;
    return {
      map,
      segment: resourceForSegment(segment, workDir),
    };
  });
  return {
    resources: [...maps.values(), ...segments.map((entry) => entry.segment)],
    segments,
  };
}

export async function downloadHlsResources(
  options: DownloadResourcesOptions,
): Promise<void> {
  let downloadedBytes = 0;
  for (const resource of options.plan.resources) {
    const size = await fileSize(resource.path);
    if (size === null) options.completed.delete(resource.id);
    else {
      options.completed.add(resource.id);
      downloadedBytes += size;
    }
  }
  const startedAt = Date.now();
  const initialBytes = downloadedBytes;
  let cursor = 0;
  const keyCache = new Map<string, Promise<Buffer>>();
  const abortController = new AbortController();
  const signal = AbortSignal.any([options.signal, abortController.signal]);
  const worker = async () => {
    for (;;) {
      const resource = options.plan.resources[cursor++];
      if (!resource) return;
      if (options.completed.has(resource.id)) continue;
      const transferred = await downloadResource(
        resource,
        options.network,
        options.requestContext,
        options.requestSession,
        keyCache,
        signal,
        (bytes) => {
          downloadedBytes += bytes;
          options.onProgress(
            progressSnapshot(
              downloadedBytes,
              initialBytes,
              startedAt,
              options.completed.size,
              options.plan.resources.length,
            ),
          );
        },
      );
      if (transferred === 0) {
        throw new DirectDownloadError("An HLS resource was empty.", true);
      }
      options.completed.add(resource.id);
      options.onCompleted(resource.id);
      options.onProgress(
        progressSnapshot(
          downloadedBytes,
          initialBytes,
          startedAt,
          options.completed.size,
          options.plan.resources.length,
        ),
      );
    }
  };
  const workers = Array.from(
    { length: Math.min(options.connections, options.plan.resources.length) },
    worker,
  );
  try {
    await Promise.all(workers);
  } catch (error) {
    abortController.abort();
    await Promise.allSettled(workers);
    throw error;
  } finally {
    abortController.abort();
  }
}

async function downloadResource(
  resource: HlsResource,
  network: DirectDownloadNetwork,
  requestContext: DirectRequestContext | null,
  requestSession: HlsRequestSession | undefined,
  keyCache: Map<string, Promise<Buffer>>,
  signal: AbortSignal,
  onChunk: (byteLength: number) => void,
): Promise<number> {
  const key = resource.key
    ? await keyFor(
        resource.key,
        network,
        requestContext,
        requestSession,
        keyCache,
        signal,
      )
    : null;
  const headers = await hlsDownloadHeaders(
    resource.url,
    requestContext,
    requestSession,
  );
  if (resource.byteRange) {
    headers.set(
      "Range",
      `bytes=${resource.byteRange.start}-${resource.byteRange.end}`,
    );
  }
  const response = await fetchDirectDownload(
    resource.url,
    headers,
    signal,
    network.dispatcher,
    requestSession,
  );
  if (response.status === 401 || response.status === 403) {
    throw await hlsDownloadHttpError(response);
  }
  if (resource.byteRange) {
    await validateExactRangeResponse(
      response,
      resource.byteRange.start,
      resource.byteRange.end,
    );
  } else if (response.status !== 200) {
    throw await hlsDownloadHttpError(response);
  }

  const decipher = key
    ? createDecipheriv(
        "aes-128-cbc",
        key,
        initializationVector(resource.key!, resource.sequence),
      )
    : null;
  const partPath = `${resource.path}.part`;
  const file = await open(partPath, "w");
  let written = 0;
  let transferred = 0;
  try {
    const reader = response.body?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        await network.throttle(value.byteLength, signal);
        transferred += value.byteLength;
        const output = decipher ? decipher.update(value) : value;
        written = await writeChunk(file, output, written);
        onChunk(value.byteLength);
      }
    }
    if (
      resource.byteRange &&
      transferred !== resource.byteRange.end - resource.byteRange.start + 1
    ) {
      throw new DirectDownloadError(
        "The server returned an incomplete HLS byte range.",
        true,
      );
    }
    if (decipher) written = await writeChunk(file, decipher.final(), written);
  } catch (error) {
    await file.close();
    await removeFile(partPath);
    throw error;
  }
  await file.close();
  if (written === 0) {
    await removeFile(partPath);
    return 0;
  }
  await rename(partPath, resource.path);
  return transferred;
}

function keyFor(
  key: HlsKey,
  network: DirectDownloadNetwork,
  requestContext: DirectRequestContext | null,
  requestSession: HlsRequestSession | undefined,
  cache: Map<string, Promise<Buffer>>,
  signal: AbortSignal,
): Promise<Buffer> {
  let pending = cache.get(key.url);
  if (!pending) {
    pending = fetchKey(
      key.url,
      network,
      requestContext,
      requestSession,
      signal,
    );
    cache.set(key.url, pending);
  }
  return pending;
}

async function fetchKey(
  url: string,
  network: DirectDownloadNetwork,
  requestContext: DirectRequestContext | null,
  requestSession: HlsRequestSession | undefined,
  signal: AbortSignal,
): Promise<Buffer> {
  const response = await fetchDirectDownload(
    url,
    await hlsDownloadHeaders(url, requestContext, requestSession),
    signal,
    network.dispatcher,
    requestSession,
  );
  if (response.status !== 200) throw await hlsDownloadHttpError(response);
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const reader = response.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 16) {
        await reader.cancel();
        throw new DirectDownloadError(
          "An HLS AES-128 key had an invalid length.",
          false,
        );
      }
      await network.throttle(value.byteLength, signal);
      chunks.push(value);
    }
  }
  const key = Buffer.concat(chunks, bytes);
  if (key.byteLength !== 16) {
    throw new DirectDownloadError(
      "An HLS AES-128 key had an invalid length.",
      false,
    );
  }
  return key;
}

function initializationVector(key: HlsKey, sequence: number): Buffer {
  if (key.ivHex) return Buffer.from(key.ivHex, "hex");
  const iv = Buffer.alloc(16);
  iv.writeBigUInt64BE(BigInt(sequence), 8);
  return iv;
}

function resourceForMap(
  map: HlsMap,
  workDir: string,
  resources: Map<string, HlsResource>,
): HlsResource {
  const descriptor = JSON.stringify(map);
  const id = `map-${stableId(descriptor)}`;
  const existing = resources.get(id);
  if (existing) return existing;
  const resource: HlsResource = {
    id,
    path: path.join(workDir, `${id}.bin`),
    url: map.url,
    byteRange: map.byteRange,
    key: map.key,
    sequence: 0,
  };
  resources.set(id, resource);
  return resource;
}

function resourceForSegment(segment: HlsSegment, workDir: string): HlsResource {
  const id = `segment-${String(segment.index).padStart(8, "0")}`;
  return {
    id,
    path: path.join(workDir, `${id}.bin`),
    url: segment.url,
    byteRange: segment.byteRange,
    key: segment.key,
    sequence: segment.sequence,
  };
}

function stableId(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}

async function fileSize(filePath: string): Promise<number | null> {
  try {
    const size = (await stat(filePath)).size;
    return size > 0 ? size : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function writeChunk(
  file: Awaited<ReturnType<typeof open>>,
  data: Uint8Array,
  position: number,
): Promise<number> {
  let offset = 0;
  while (offset < data.byteLength) {
    const result = await file.write(
      data,
      offset,
      data.byteLength - offset,
      position + offset,
    );
    if (result.bytesWritten === 0) {
      throw new DirectDownloadError(
        "The destination stopped accepting HLS data.",
        false,
      );
    }
    offset += result.bytesWritten;
  }
  return position + data.byteLength;
}

async function removeFile(filePath: string): Promise<void> {
  try {
    await unlink(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

function progressSnapshot(
  downloadedBytes: number,
  initialBytes: number,
  startedAt: number,
  completedResources: number,
  totalResources: number,
): HlsDownloadProgress {
  const elapsedSeconds = Math.max((Date.now() - startedAt) / 1000, 0.001);
  return {
    downloadedBytes,
    totalBytes: null,
    speedBps: (downloadedBytes - initialBytes) / elapsedSeconds,
    etaSeconds: null,
    percent: (completedResources / totalResources) * 100,
  };
}
