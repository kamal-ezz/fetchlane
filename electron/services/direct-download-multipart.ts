import { open, type FileHandle } from "node:fs/promises";
import type {
  DirectDownloadCheckpoint,
  DirectDownloadPart,
  DirectDownloadProgress,
} from "./direct-download.types";
import { DirectDownloadError } from "./direct-download-error";
import {
  directDownloadHeaders,
  fetchDirectDownload,
  validateRangeResponse,
} from "./direct-download-http";
import type { DirectRequestContext } from "./request-context";
import type { DirectDownloadNetwork } from "./direct-download-network";

const MAX_PARTS = 16;
const MIN_BYTES_PER_PART = 2 * 1024 * 1024;
const CHECKPOINT_INTERVAL_MS = 500;
const CHECKPOINT_BYTES = 8 * 1024 * 1024;

interface MultipartDownloadOptions {
  checkpoint: DirectDownloadCheckpoint;
  truncate: boolean;
  signal: AbortSignal;
  onCheckpoint: (checkpoint: DirectDownloadCheckpoint) => void;
  onProgress: (progress: DirectDownloadProgress) => void;
  requestContext: DirectRequestContext | null;
  network: DirectDownloadNetwork;
}

interface MultipartDownloadResult {
  downloadedBytes: number;
  parts: DirectDownloadPart[];
}

export function createDownloadParts(
  totalBytes: number,
  requestedParts: number,
): DirectDownloadPart[] {
  const count = Math.min(
    MAX_PARTS,
    Math.max(1, Math.floor(requestedParts)),
    Math.ceil(totalBytes / MIN_BYTES_PER_PART),
  );
  if (count <= 1) return [];
  const baseLength = Math.floor(totalBytes / count);
  const remainder = totalBytes % count;
  const parts: DirectDownloadPart[] = [];
  let start = 0;
  for (let index = 0; index < count; index++) {
    const length = baseLength + (index < remainder ? 1 : 0);
    parts.push({
      index,
      start,
      end: start + length - 1,
      downloaded: 0,
    });
    start += length;
  }
  return parts;
}

export function areValidDownloadParts(
  parts: readonly DirectDownloadPart[],
  totalBytes: number,
): boolean {
  if (parts.length < 2 || parts.length > MAX_PARTS) return false;
  let expectedStart = 0;
  for (const [index, part] of parts.entries()) {
    const length = part.end - part.start + 1;
    if (
      part.index !== index ||
      part.start !== expectedStart ||
      length <= 0 ||
      part.downloaded < 0 ||
      part.downloaded > length ||
      !Number.isSafeInteger(part.index) ||
      !Number.isSafeInteger(part.start) ||
      !Number.isSafeInteger(part.end) ||
      !Number.isSafeInteger(part.downloaded)
    ) {
      return false;
    }
    expectedStart = part.end + 1;
  }
  return expectedStart === totalBytes;
}

export async function runMultipartDownload(
  options: MultipartDownloadOptions,
): Promise<MultipartDownloadResult> {
  const totalBytes = options.checkpoint.totalBytes;
  if (totalBytes === null) {
    throw new DirectDownloadError(
      "Multipart download requires a known file size.",
      false,
    );
  }
  const parts = options.checkpoint.parts.map((part) => ({ ...part }));
  const file = await open(
    options.checkpoint.tempPath,
    options.truncate ? "w+" : "r+",
  );
  if (options.truncate) {
    try {
      await file.truncate(totalBytes);
    } catch (error) {
      await file.close();
      throw error;
    }
  }

  const abortController = new AbortController();
  const signal = AbortSignal.any([options.signal, abortController.signal]);
  const writer = new PositionalWriter(file);
  const startedAt = Date.now();
  const initialBytes = downloadedPartBytes(parts);
  let downloadedBytes = initialBytes;
  let checkpointBytes = 0;
  let lastCheckpointAt = startedAt;

  const persistCheckpoint = () => {
    options.onCheckpoint({
      ...options.checkpoint,
      parts: parts.map((part) => ({ ...part })),
    });
    checkpointBytes = 0;
    lastCheckpointAt = Date.now();
  };
  const recordChunk = (part: DirectDownloadPart, byteLength: number) => {
    part.downloaded += byteLength;
    downloadedBytes += byteLength;
    checkpointBytes += byteLength;
    const now = Date.now();
    options.onProgress(
      progressSnapshot(
        downloadedBytes,
        totalBytes,
        now - startedAt,
        initialBytes,
      ),
    );
    if (
      checkpointBytes >= CHECKPOINT_BYTES ||
      now - lastCheckpointAt >= CHECKPOINT_INTERVAL_MS
    ) {
      persistCheckpoint();
    }
  };
  const workers = parts.map((part) =>
    downloadPart(
      options.checkpoint,
      part,
      totalBytes,
      signal,
      writer,
      recordChunk,
      options.requestContext,
      options.network,
    ),
  );

  try {
    await Promise.all(workers);
  } catch (error) {
    abortController.abort();
    await Promise.allSettled(workers);
    persistCheckpoint();
    throw error;
  } finally {
    abortController.abort();
    await file.close();
  }
  persistCheckpoint();
  return {
    downloadedBytes,
    parts: parts.map((part) => ({ ...part })),
  };
}

async function downloadPart(
  checkpoint: DirectDownloadCheckpoint,
  part: DirectDownloadPart,
  totalBytes: number,
  signal: AbortSignal,
  writer: PositionalWriter,
  recordChunk: (part: DirectDownloadPart, byteLength: number) => void,
  requestContext: DirectRequestContext | null,
  network: DirectDownloadNetwork,
): Promise<void> {
  const expectedBytes = part.end - part.start + 1;
  if (part.downloaded === expectedBytes) return;
  const requestStart = part.start + part.downloaded;
  const headers = directDownloadHeaders(checkpoint.url, requestContext);
  headers.set("Range", `bytes=${requestStart}-${part.end}`);
  headers.set("If-Range", resumeValidator(checkpoint));
  const response = await fetchDirectDownload(
    checkpoint.url,
    headers,
    signal,
    network.dispatcher,
  );
  await validateRangeResponse(response, requestStart, part.end, totalBytes);

  let position = requestStart;
  const reader = response.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (position + value.byteLength - 1 > part.end) {
        await reader.cancel();
        throw new DirectDownloadError(
          "A range response exceeded its assigned byte interval.",
          false,
        );
      }
      await network.throttle(value.byteLength, signal);
      await writer.write(value, position);
      position += value.byteLength;
      recordChunk(part, value.byteLength);
    }
  }
  if (position - 1 !== part.end) {
    throw new DirectDownloadError(
      `A range connection ended after ${position - requestStart} of ${part.end - requestStart + 1} bytes.`,
      true,
    );
  }
}

class PositionalWriter {
  private pending = Promise.resolve();

  constructor(private readonly file: FileHandle) {}

  write(data: Uint8Array, position: number): Promise<void> {
    const write = this.pending.then(() =>
      writeFully(this.file, data, position),
    );
    this.pending = write;
    return write;
  }
}

async function writeFully(
  file: FileHandle,
  data: Uint8Array,
  position: number,
): Promise<void> {
  let written = 0;
  while (written < data.byteLength) {
    const result = await file.write(
      data,
      written,
      data.byteLength - written,
      position + written,
    );
    if (result.bytesWritten === 0) {
      throw new DirectDownloadError(
        "The destination stopped accepting downloaded data.",
        false,
      );
    }
    written += result.bytesWritten;
  }
}

function resumeValidator(checkpoint: DirectDownloadCheckpoint): string {
  if (checkpoint.etag && !checkpoint.etag.startsWith("W/")) {
    return checkpoint.etag;
  }
  if (checkpoint.lastModified) return checkpoint.lastModified;
  throw new DirectDownloadError(
    "The server did not provide a safe resume validator.",
    false,
  );
}

function downloadedPartBytes(parts: readonly DirectDownloadPart[]): number {
  return parts.reduce((total, part) => total + part.downloaded, 0);
}

function progressSnapshot(
  downloadedBytes: number,
  totalBytes: number,
  elapsedMs: number,
  initialBytes: number,
): DirectDownloadProgress {
  const elapsedSeconds = Math.max(elapsedMs / 1000, 0.001);
  const speedBps = (downloadedBytes - initialBytes) / elapsedSeconds;
  return {
    downloadedBytes,
    totalBytes,
    speedBps,
    etaSeconds: speedBps > 0 ? (totalBytes - downloadedBytes) / speedBps : null,
    percent: Math.min(100, (downloadedBytes / totalBytes) * 100),
  };
}
