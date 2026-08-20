import type { DownloadStage, Progress } from "./manager.types";

const PROGRESS_PREFIX = "PROGRESS|";

export const PROGRESS_TEMPLATE =
  "PROGRESS|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress.fragment_index)s|%(progress.fragment_count)s";

export interface StreamProgressTracker {
  baseDownloaded: number;
  baseTotal: number;
  stream: Progress | null;
  stage: DownloadStage | null;
}

export function emptyProgress(): Progress {
  return {
    downloadedBytes: null,
    totalBytes: null,
    totalBytesEstimate: null,
    speedBps: null,
    etaSeconds: null,
    percent: null,
    fragmentIndex: null,
    fragmentCount: null,
  };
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
    fragmentIndex: parsePositiveInteger(parts[5]),
    fragmentCount: parsePositiveInteger(parts[6]),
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
    fragmentIndex: next.fragmentIndex,
    fragmentCount: next.fragmentCount,
    percent:
      downloadedBytes != null && basis != null && basis > 0
        ? Math.min(100, (downloadedBytes / basis) * 100)
        : null,
    stage: tracker.stage,
  };
}

export function parseOutputPath(line: string): string | null {
  const match =
    /^\[(?:download|ExtractAudio|VideoConvertor)\]\s+Destination:\s+(.+)$/.exec(
      line,
    ) ?? /^\[Merger\]\s+Merging formats into\s+"?(.+?)"?\s*$/.exec(line);
  return match ? match[1].trim() : null;
}

function parseNumber(value: string | undefined): number | null {
  const normalized = value?.trim();
  if (!normalized || normalized === "NA" || normalized === "None") return null;
  const parsed = Number(normalized);
  return Number.isNaN(parsed) ? null : parsed;
}

function parsePositiveInteger(value: string | undefined): number | null {
  const parsed = parseNumber(value);
  return parsed !== null && Number.isInteger(parsed) && parsed > 0
    ? parsed
    : null;
}
