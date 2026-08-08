import { open } from "node:fs/promises";
import type {
  DirectDownloadCheckpoint,
  DirectDownloadProgress,
} from "./direct-download.types";
import { DirectDownloadError } from "./direct-download-error";
import {
  createDirectDownloadCheckpoint,
  directDownloadFileSize,
  finalizeDirectDownload,
  validateDirectDownloadCheckpointPaths,
} from "./direct-download-file";
import {
  directDownloadHeaders,
  directDownloadHttpError,
  fetchDirectDownload,
  probeDirectDownloadSource,
  responseTotalBytes,
  type SourceProbe,
  validatePartialResponse,
} from "./direct-download-http";
import {
  areValidDownloadParts,
  createDownloadParts,
  runMultipartDownload,
} from "./direct-download-multipart";
import { openRequestContext } from "./request-context";
import {
  createDirectDownloadNetwork,
  type DirectDownloadNetwork,
} from "./direct-download-network";

export { isRetryableDirectDownloadError } from "./direct-download-error";
export { discardDirectDownload } from "./direct-download-file";

export interface DirectDownloadOptions {
  jobId: string;
  url: string;
  outputDir: string;
  title: string | null;
  outputTemplate: string | null;
  connections: number;
  rateLimit: string;
  proxy: string;
  requestContext?: string;
  checkpoint: DirectDownloadCheckpoint | null;
  signal: AbortSignal;
  onCheckpoint: (checkpoint: DirectDownloadCheckpoint) => void;
  onProgress: (progress: DirectDownloadProgress) => void;
}

export interface DirectDownloadResult {
  outputPath: string;
  downloadedBytes: number;
  totalBytes: number | null;
}

export async function runDirectDownload(
  options: DirectDownloadOptions,
): Promise<DirectDownloadResult> {
  const network = await createDirectDownloadNetwork(
    options.rateLimit,
    options.proxy,
  );
  try {
    return await downloadDirect(options, network);
  } finally {
    await network.close();
  }
}

async function downloadDirect(
  options: DirectDownloadOptions,
  network: DirectDownloadNetwork,
): Promise<DirectDownloadResult> {
  let checkpoint = options.checkpoint;
  if (checkpoint) {
    if (checkpoint.jobId !== options.jobId) {
      throw new Error("Direct checkpoint job ID mismatch.");
    }
    validateDirectDownloadCheckpointPaths(checkpoint);
    if (checkpoint.phase === "published") {
      const outputBytes = await directDownloadFileSize(checkpoint.outputPath);
      if (outputBytes !== null) {
        return {
          outputPath: checkpoint.outputPath,
          downloadedBytes: outputBytes,
          totalBytes: checkpoint.totalBytes,
        };
      }
      checkpoint = { ...checkpoint, phase: "downloading" };
      options.onCheckpoint(checkpoint);
    }
  }
  const requestContext = openRequestContext(
    options.requestContext,
    options.url,
  );
  const probe = await probeDirectDownloadSource(
    options.url,
    options.signal,
    requestContext,
    network.dispatcher,
  );
  checkpoint ??= await createDirectDownloadCheckpoint({
    jobId: options.jobId,
    url: probe.url,
    sourceFilename: probe.filename,
    outputDir: options.outputDir,
    title: options.title,
    outputTemplate: options.outputTemplate,
    etag: probe.etag,
    lastModified: probe.lastModified,
    totalBytes: probe.totalBytes,
    onCheckpoint: options.onCheckpoint,
  });
  validateDirectDownloadCheckpointPaths(checkpoint);
  const completedBytes = options.checkpoint
    ? await completedOutputBytes(checkpoint, probe)
    : null;
  if (completedBytes !== null) {
    return {
      outputPath: checkpoint.outputPath,
      downloadedBytes: completedBytes,
      totalBytes: checkpoint.totalBytes,
    };
  }
  const multipart = await prepareMultipartDownload(
    checkpoint,
    probe,
    options.connections,
    options.onCheckpoint,
  );
  checkpoint = multipart.checkpoint;
  if (multipart.enabled) {
    const result = await runMultipartDownload({
      checkpoint,
      truncate: multipart.truncate,
      signal: options.signal,
      onCheckpoint: options.onCheckpoint,
      onProgress: options.onProgress,
      requestContext,
      network,
    });
    if (result.downloadedBytes !== checkpoint.totalBytes) {
      throw new DirectDownloadError(
        "The multipart download finished with an incomplete byte count.",
        true,
      );
    }
    checkpoint = { ...checkpoint, parts: result.parts };
    const outputPath = await finalizeDirectDownload(
      checkpoint,
      options.onCheckpoint,
    );
    return {
      outputPath,
      downloadedBytes: result.downloadedBytes,
      totalBytes: checkpoint.totalBytes,
    };
  }

  let offset = multipart.restartSingle
    ? 0
    : await resumableOffset(checkpoint, probe);

  if (offset === 0) {
    checkpoint = {
      ...checkpoint,
      url: probe.url,
      etag: probe.etag,
      lastModified: probe.lastModified,
      totalBytes: probe.totalBytes,
      parts: [],
      phase: "downloading",
    };
    options.onCheckpoint(checkpoint);
  }

  if (offset > 0 && checkpoint.totalBytes === offset) {
    const outputPath = await finalizeDirectDownload(
      checkpoint,
      options.onCheckpoint,
    );
    return {
      outputPath,
      downloadedBytes: offset,
      totalBytes: checkpoint.totalBytes,
    };
  }

  const headers = directDownloadHeaders(probe.url, requestContext);
  if (offset > 0) {
    headers.set("Range", `bytes=${offset}-`);
    headers.set("If-Range", resumeValidator(checkpoint));
  }
  const response = await fetchDirectDownload(
    probe.url,
    headers,
    options.signal,
    network.dispatcher,
  );
  let restarted = false;
  if (
    offset > 0 &&
    response.status === 416 &&
    checkpoint.totalBytes === offset
  ) {
    await response.body?.cancel();
    const outputPath = await finalizeDirectDownload(
      checkpoint,
      options.onCheckpoint,
    );
    return {
      outputPath,
      downloadedBytes: offset,
      totalBytes: checkpoint.totalBytes,
    };
  }
  if (offset > 0 && response.status === 200) {
    offset = 0;
    restarted = true;
  } else if (offset > 0) {
    await validatePartialResponse(response, offset);
  } else if (response.status === 206) {
    await validatePartialResponse(response, 0);
  } else if (response.status !== 200) {
    throw await directDownloadHttpError(response);
  }

  const responseTotal = responseTotalBytes(response, offset);
  if (
    offset > 0 &&
    checkpoint.totalBytes !== null &&
    responseTotal !== null &&
    checkpoint.totalBytes !== responseTotal
  ) {
    await response.body?.cancel();
    throw new DirectDownloadError(
      "The remote file size changed while resuming the download.",
      false,
    );
  }
  checkpoint = {
    ...checkpoint,
    url: response.url || probe.url,
    etag: response.headers.get("etag") ?? probe.etag,
    lastModified: response.headers.get("last-modified") ?? probe.lastModified,
    totalBytes: responseTotal ?? (restarted ? null : checkpoint.totalBytes),
  };
  options.onCheckpoint(checkpoint);

  const file = await open(checkpoint.tempPath, offset > 0 ? "r+" : "w");
  let downloadedBytes = offset;
  const startedAt = Date.now();
  try {
    const reader = response.body?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (
          checkpoint.totalBytes !== null &&
          downloadedBytes + value.byteLength > checkpoint.totalBytes
        ) {
          await reader.cancel();
          throw new DirectDownloadError(
            "The server sent more data than the declared file size.",
            false,
          );
        }
        await network.throttle(value.byteLength, options.signal);
        await writeFully(file, value, downloadedBytes);
        downloadedBytes += value.byteLength;
        options.onProgress(
          progressSnapshot(
            downloadedBytes,
            checkpoint.totalBytes,
            startedAt,
            offset,
          ),
        );
      }
    }
  } finally {
    await file.close();
  }

  if (
    checkpoint.totalBytes !== null &&
    downloadedBytes !== checkpoint.totalBytes
  ) {
    throw new DirectDownloadError(
      `The connection ended after ${downloadedBytes} of ${checkpoint.totalBytes} bytes.`,
      true,
    );
  }

  const outputPath = await finalizeDirectDownload(
    checkpoint,
    options.onCheckpoint,
  );
  return {
    outputPath,
    downloadedBytes,
    totalBytes: checkpoint.totalBytes,
  };
}

interface MultipartPreparation {
  checkpoint: DirectDownloadCheckpoint;
  enabled: boolean;
  truncate: boolean;
  restartSingle: boolean;
}

async function prepareMultipartDownload(
  checkpoint: DirectDownloadCheckpoint,
  probe: SourceProbe,
  connections: number,
  onCheckpoint: (checkpoint: DirectDownloadCheckpoint) => void,
): Promise<MultipartPreparation> {
  const resumeSafe = validatorsMatch(checkpoint, probe);
  const tempBytes = await directDownloadFileSize(checkpoint.tempPath);
  if (
    checkpoint.totalBytes !== null &&
    resumeSafe &&
    areValidDownloadParts(checkpoint.parts, checkpoint.totalBytes) &&
    tempBytes === checkpoint.totalBytes
  ) {
    checkpoint = { ...checkpoint, url: probe.url };
    onCheckpoint(checkpoint);
    return {
      checkpoint,
      enabled: true,
      truncate: false,
      restartSingle: false,
    };
  }

  const hadParts = checkpoint.parts.length > 0;
  if (!hadParts && resumeSafe && tempBytes !== null && tempBytes > 0) {
    return {
      checkpoint,
      enabled: false,
      truncate: false,
      restartSingle: false,
    };
  }

  const parts =
    probe.acceptsRanges &&
    probe.totalBytes !== null &&
    hasSafeValidator(probe.etag, probe.lastModified)
      ? createDownloadParts(probe.totalBytes, connections)
      : [];
  checkpoint = {
    ...checkpoint,
    url: probe.url,
    etag: probe.etag,
    lastModified: probe.lastModified,
    totalBytes: probe.totalBytes,
    parts,
  };
  onCheckpoint(checkpoint);
  return {
    checkpoint,
    enabled: parts.length > 0,
    truncate: parts.length > 0,
    restartSingle: parts.length === 0 && (!resumeSafe || hadParts),
  };
}

async function resumableOffset(
  checkpoint: DirectDownloadCheckpoint,
  probe: SourceProbe,
): Promise<number> {
  const size = await directDownloadFileSize(checkpoint.tempPath);
  if (
    size === null ||
    size === 0 ||
    !probe.acceptsRanges ||
    !validatorsMatch(checkpoint, probe) ||
    (probe.totalBytes !== null && size > probe.totalBytes)
  ) {
    return 0;
  }
  return size;
}

async function completedOutputBytes(
  checkpoint: DirectDownloadCheckpoint,
  probe: SourceProbe,
): Promise<number | null> {
  if (checkpoint.totalBytes === null || !validatorsMatch(checkpoint, probe)) {
    return null;
  }
  const [tempBytes, outputBytes] = await Promise.all([
    directDownloadFileSize(checkpoint.tempPath),
    directDownloadFileSize(checkpoint.outputPath),
  ]);
  return tempBytes === null && outputBytes === checkpoint.totalBytes
    ? outputBytes
    : null;
}

function validatorsMatch(
  checkpoint: DirectDownloadCheckpoint,
  probe: SourceProbe,
): boolean {
  if (
    checkpoint.totalBytes !== null &&
    probe.totalBytes !== null &&
    checkpoint.totalBytes !== probe.totalBytes
  ) {
    return false;
  }
  if (checkpoint.etag && !checkpoint.etag.startsWith("W/")) {
    return checkpoint.etag === probe.etag;
  }
  return Boolean(
    checkpoint.lastModified &&
      probe.lastModified &&
      checkpoint.lastModified === probe.lastModified,
  );
}

function hasSafeValidator(
  etag: string | null,
  lastModified: string | null,
): boolean {
  return Boolean((etag && !etag.startsWith("W/")) || lastModified);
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

async function writeFully(
  file: Awaited<ReturnType<typeof open>>,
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

function progressSnapshot(
  downloadedBytes: number,
  totalBytes: number | null,
  startedAt: number,
  initialBytes: number,
): DirectDownloadProgress {
  const elapsedSeconds = Math.max((Date.now() - startedAt) / 1000, 0.001);
  const speedBps = (downloadedBytes - initialBytes) / elapsedSeconds;
  const remaining = totalBytes === null ? null : totalBytes - downloadedBytes;
  return {
    downloadedBytes,
    totalBytes,
    speedBps,
    etaSeconds:
      remaining !== null && speedBps > 0 ? remaining / speedBps : null,
    percent:
      totalBytes !== null && totalBytes > 0
        ? Math.min(100, (downloadedBytes / totalBytes) * 100)
        : null,
  };
}
