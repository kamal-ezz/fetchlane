import type { DownloadStage, Progress } from "../shared/job.types";

const PROGRESS_PREFIX = "PROGRESS|";

export const PROGRESS_TEMPLATE =
  "PROGRESS|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s";

const FINAL_OUTPUT_PREFIX = "FETCHLANE_OUTPUT|";
export const FINAL_OUTPUT_TEMPLATE = `after_move:${FINAL_OUTPUT_PREFIX}%(filepath)j`;

export function parseFinalOutputPath(line: string): string | null {
  if (!line.startsWith(FINAL_OUTPUT_PREFIX)) return null;
  try {
    const file: unknown = JSON.parse(line.slice(FINAL_OUTPUT_PREFIX.length));
    return typeof file === "string" && file ? file : null;
  } catch {
    return null;
  }
}

export interface StreamProgressTracker {
  baseDownloaded: number;
  baseTotal: number;
  stream: Progress | null;
  stage: DownloadStage | null;
}

export function parseProgressLine(line: string): Progress | null {
  if (!line.startsWith(PROGRESS_PREFIX)) return null;
  const parts = line.slice(PROGRESS_PREFIX.length).split("|");
  const downloadedBytes = parseNumber(parts[0]);
  const totalBytes = parseNumber(parts[1]);
  const totalBytesEstimate = parseNumber(parts[2]);
  const basis = totalBytes ?? totalBytesEstimate;
  return {
    downloadedBytes,
    totalBytes,
    totalBytesEstimate,
    speedBps: parseNumber(parts[3]),
    etaSeconds: parseNumber(parts[4]),
    percent:
      downloadedBytes !== null && basis !== null && basis > 0
        ? (downloadedBytes / basis) * 100
        : null,
  };
}

export function newStreamTracker(): StreamProgressTracker {
  return { baseDownloaded: 0, baseTotal: 0, stream: null, stage: null };
}

export function accumulateProgress(
  tracker: StreamProgressTracker,
  next: Progress,
): Progress {
  const previous = tracker.stream;
  const newStream =
    previous?.downloadedBytes != null &&
    next.downloadedBytes != null &&
    next.downloadedBytes < previous.downloadedBytes;
  if (newStream && previous.downloadedBytes != null) {
    tracker.baseDownloaded += previous.downloadedBytes;
    tracker.baseTotal +=
      previous.totalBytes ??
      previous.totalBytesEstimate ??
      previous.downloadedBytes;
    tracker.stage = "audio";
  }

  const carry = newStream ? null : previous;
  const streamDownloaded =
    next.downloadedBytes ?? carry?.downloadedBytes ?? null;
  const streamTotal = next.totalBytes ?? carry?.totalBytes ?? null;
  const streamEstimate =
    next.totalBytesEstimate ?? carry?.totalBytesEstimate ?? null;
  tracker.stream = {
    ...next,
    downloadedBytes: streamDownloaded,
    totalBytes: streamTotal,
    totalBytesEstimate: streamEstimate,
  };

  const downloadedBytes =
    streamDownloaded != null
      ? tracker.baseDownloaded + streamDownloaded
      : tracker.baseDownloaded > 0
        ? tracker.baseDownloaded
        : null;
  const totalBytes =
    streamTotal != null ? tracker.baseTotal + streamTotal : null;
  const totalBytesEstimate =
    (streamTotal ?? streamEstimate) != null
      ? tracker.baseTotal + (streamTotal ?? streamEstimate)!
      : null;
  const basis = totalBytes ?? totalBytesEstimate;
  return {
    downloadedBytes,
    totalBytes,
    totalBytesEstimate,
    speedBps: next.speedBps,
    etaSeconds: next.etaSeconds,
    percent:
      downloadedBytes != null && basis != null && basis > 0
        ? Math.min(100, (downloadedBytes / basis) * 100)
        : null,
    stage: tracker.stage,
  };
}

export function parseOutputPath(line: string): string | null {
  const finalOutput = parseFinalOutputPath(line);
  if (finalOutput) return finalOutput;
  const match =
    /^\[(?:download|ExtractAudio|VideoConvertor)\]\s+Destination:\s+(.+)$/.exec(
      line,
    ) ??
    /^\[VideoConvertor\]\s+Converting video from \S+ to \S+; Destination:\s+(.+)$/.exec(
      line,
    ) ??
    /^\[Merger\]\s+Merging formats into\s+"?(.+?)"?\s*$/.exec(line) ??
    /^\[download\]\s+(.+) has already been downloaded$/.exec(line);
  return match ? match[1].trim() : null;
}

function parseNumber(value: string | undefined): number | null {
  const normalized = value?.trim();
  if (!normalized || normalized === "NA" || normalized === "None") return null;
  const parsed = Number(normalized);
  return Number.isNaN(parsed) ? null : parsed;
}
