import { spawn, ChildProcess } from "child_process";
import { randomUUID } from "crypto";
import type { YtdlpBin } from "./ytdlp";
import { JobsDb, isTerminal } from "./db";

const PROGRESS_PREFIX = "PROGRESS|";
export const PROGRESS_TEMPLATE =
  "PROGRESS|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s";
const LOG_TAIL_MAX = 200;
const MAX_AUTO_RETRY_ATTEMPTS = 3;
const AUTO_RETRY_BASE_DELAY_MS = 1500;
const RETRYABLE_FAILURE_PATTERNS = [
  /\b(?:timed out|time-out)\b/i,
  /\b(?:connection reset|connection refused|connection aborted)\b/i,
  /\bremote end closed connection\b/i,
  /\bnetwork is unreachable\b/i,
  /\btemporary failure in name resolution\b/i,
  /\b(?:tls|ssl).*(?:closed|reset|timed out|eof)\b/i,
  /\bproxy(?:error|\s+error)?\b/i,
  /\b(?:http|http error)\s*(?:408|409|425|429|500|502|503|504|521|522|524)\b/i,
  /\b(?:read|write)\s+error\b/i,
  /\bincomplete(?: read)?\b/i,
  /\bchunkedencodingerror\b/i,
  /\bfragment\b.*\b(?:failed|unavailable|error)\b/i,
] as const;

const FRIENDLY_NETWORK_FAILURE_PATTERNS = [
  ...RETRYABLE_FAILURE_PATTERNS,
  /\b(?:getaddrinfo failed|name or service not known|network error|connection error)\b/i,
  /\b(?:http|http error)\s*5\d\d\b/i,
] as const;

const FAILURE_FALLBACK_MAX_LENGTH = 180;
const FAILURE_FALLBACK_PREFIX = "yt-dlp failed: ";
const RECENT_STDERR_MAX_LINES = 20;
const MAX_NETWORK_RETRIES = 100;
const MAX_CONCURRENT_FRAGMENTS = 16;
const PROGRESS_EMIT_INTERVAL_MS = 150;
const POSTPROCESS_LINE_RE =
  /^\[(?:Merger|ExtractAudio|VideoConvertor|VideoRemuxer|Fixup[^\]]*|EmbedThumbnail|EmbedSubtitle|Metadata|SponsorBlock|ModifyChapters|SplitChapters)\]/;

export type JobState =
  | "queued"
  | "running"
  | "pausing"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

/**
 * What the running yt-dlp process is currently working on. Absent/null for
 * the first (or only) stream; "audio" once a merged download moves on to its
 * audio stream; "processing" while ffmpeg merges or post-processes.
 */
export type DownloadStage = "audio" | "processing";

export interface Progress {
  downloadedBytes: number | null;
  totalBytes: number | null;
  totalBytesEstimate: number | null;
  speedBps: number | null;
  etaSeconds: number | null;
  percent: number | null;
  stage?: DownloadStage | null;
}

export interface JobSpec {
  url: string;
  format: string | null;
  outputTemplate: string | null;
  outputDir: string;
  presetId: string | null;
  extraArgs: string[];
  title: string | null;
  playlistItems: string | null;
  /** Snapshot/overrides for this job; absent on legacy persisted jobs. */
  networkOptions?: Partial<NetworkOptions> | null;
  /** Original collection metadata; never used directly as a filesystem path. */
  collection?: CollectionContext | null;
}

export interface NetworkOptions {
  rateLimit: string;
  retries: number;
  concurrentFragments: number;
  proxy: string;
}

export interface CollectionContext {
  sourceUrl: string;
  title: string | null;
  index: number;
  total: number;
}

export interface Job {
  id: string;
  spec: JobSpec;
  state: JobState;
  progress: Progress;
  error: string | null;
  logTail: string[];
  outputFile: string | null;
  queuePosition: number | null;
  createdAt: number;
  finishedAt: number | null;
}

function emptyProgress(): Progress {
  return {
    downloadedBytes: null,
    totalBytes: null,
    totalBytesEstimate: null,
    speedBps: null,
    etaSeconds: null,
    percent: null,
  };
}

export function parseProgressLine(line: string): Progress | null {
  if (!line.startsWith(PROGRESS_PREFIX)) return null;
  const parts = line.slice(PROGRESS_PREFIX.length).split("|");
  const parseNum = (s: string): number | null => {
    const t = s.trim();
    if (!t || t === "NA" || t === "None") return null;
    const n = Number(t);
    return isNaN(n) ? null : n;
  };
  const dl = parseNum(parts[0] ?? "");
  const total = parseNum(parts[1] ?? "");
  const estimate = parseNum(parts[2] ?? "");
  const speed = parseNum(parts[3] ?? "");
  const eta = parseNum(parts[4] ?? "");
  const basis = total ?? estimate;
  const percent =
    dl !== null && basis !== null && basis > 0 ? (dl / basis) * 100 : null;
  return {
    downloadedBytes: dl,
    totalBytes: total,
    totalBytesEstimate: estimate,
    speedBps: speed,
    etaSeconds: eta,
    percent,
  };
}

export interface StreamProgressTracker {
  baseDownloaded: number;
  baseTotal: number;
  stream: Progress | null;
  stage: DownloadStage | null;
}

export function newStreamTracker(): StreamProgressTracker {
  return { baseDownloaded: 0, baseTotal: 0, stream: null, stage: null };
}

/**
 * yt-dlp reports progress per stream, so a merged video+audio download
 * restarts at 0% when the audio stream begins and the bar appears to jump
 * backwards. Fold finished streams into a running base so the job-level
 * progress keeps moving forward across streams.
 */
export function accumulateProgress(
  tracker: StreamProgressTracker,
  next: Progress,
): Progress {
  const prev = tracker.stream;
  const isNewStream =
    prev?.downloadedBytes != null &&
    next.downloadedBytes != null &&
    next.downloadedBytes < prev.downloadedBytes;
  if (isNewStream && prev.downloadedBytes != null) {
    tracker.baseDownloaded += prev.downloadedBytes;
    tracker.baseTotal +=
      prev.totalBytes ?? prev.totalBytesEstimate ?? prev.downloadedBytes;
    // With "<video>+bestaudio" the second stream is the audio track.
    tracker.stage = "audio";
  }

  // Carry the current stream's counters forward when a line omits them.
  const carry = isNewStream ? null : prev;
  const streamDownloaded = next.downloadedBytes ?? carry?.downloadedBytes ?? null;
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

// yt-dlp emits lines like:
//   [download] Destination: /path/to/file.mp4
//   [Merger] Merging formats into "/path/to/file.mp4"
//   [ExtractAudio] Destination: /path/to/file.mp3
//   [Fixup...] ...
// The last one wins so the final merged/extracted file is preferred.
export function parseOutputPath(line: string): string | null {
  const m =
    /^\[(?:download|ExtractAudio|VideoConvertor)\]\s+Destination:\s+(.+)$/.exec(
      line,
    ) ?? /^\[Merger\]\s+Merging formats into\s+"?(.+?)"?\s*$/.exec(line);
  return m ? m[1].trim() : null;
}

type Emit = (channel: string, data: unknown) => void;

interface RunningJob {
  proc: ChildProcess | null;
  pauseRequested: boolean;
  cancelRequested: boolean;
  retryTimer: NodeJS.Timeout | null;
  wakeRetryWait: (() => void) | null;
  attempt: number;
  tracker: StreamProgressTracker;
}

interface AttemptResult {
  exitCode: number | null;
  lastStderrLine: string | null;
  recentStderrLines: string[];
}

function normalizedFailureText(lines: readonly (string | null)[]): string {
  return lines
    .filter((line): line is string => Boolean(line?.trim()))
    .map((line) => line.replace(/\u001b\[[0-?]*[ -\/]*[@-~]/g, ""))
    .join("\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function conciseFailureFallback(line: string | null): string {
  const cleaned = (line ?? "")
    .replace(/\u001b\[[0-?]*[ -\/]*[@-~]/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/^\s*(?:error\s*:\s*)+/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "yt-dlp exited with non-zero status";
  const maxDetailLength =
    FAILURE_FALLBACK_MAX_LENGTH - FAILURE_FALLBACK_PREFIX.length;
  const shortened =
    cleaned.length > maxDetailLength
      ? `${cleaned.slice(0, maxDetailLength - 3).trimEnd()}...`
      : cleaned;
  return `${FAILURE_FALLBACK_PREFIX}${shortened}`;
}

/**
 * Turn yt-dlp's recent stderr into a short message suitable for Job.error.
 * The stderr itself remains in Job.logTail; this helper only returns UI text.
 */
export function classifyDownloadFailure(
  lastStderrLine: string | null,
  recentStderrLines: readonly string[] = [],
  exitCode: number | null = 1,
): string {
  const text = normalizedFailureText([
    ...recentStderrLines.slice(-RECENT_STDERR_MAX_LINES),
    lastStderrLine,
  ]);
  if (!text) {
    return exitCode === null
      ? "The download process stopped unexpectedly. Try again."
      : "yt-dlp exited with a download error. Try again.";
  }

  if (
    /\b(?:ffmpeg|ffprobe)\b/.test(text) ||
    /\bpost[- ]?processing\b.*\b(?:error|failed|unable|could not)\b/.test(text)
  ) {
    return "FFmpeg is required to finish this download. Install FFmpeg and try again.";
  }
  if (
    /\b(?:drm|widevine|fairplay|playready)\b/.test(text) ||
    /\bencrypted media\b/.test(text)
  ) {
    return "This media uses DRM and cannot be downloaded by Fetchlane.";
  }
  if (
    /\b(?:not available|blocked)\b.*\b(?:country|region)\b/.test(text) ||
    /\b(?:country|region)\b.*\b(?:restriction|restricted|blocked|unavailable)\b/.test(
      text,
    ) ||
    /\bgeo(?:graphical)?(?: restriction|blocked|block)\b/.test(text)
  ) {
    return "This video is restricted in your region. Try a permitted region or another video.";
  }
  if (
    /\b(?:private|deleted|removed|terminated)\b/.test(text) ||
    /\b(?:video|content|page)\b.*\b(?:unavailable|does not exist|no longer available)\b/.test(
      text,
    ) ||
    /\b(?:unavailable|does not exist|no longer available)\b.*\b(?:video|content|page)\b/.test(
      text,
    )
  ) {
    return "This video is private, unavailable, or deleted. Verify the URL and access permissions.";
  }
  if (
    /\b(?:login|log in|sign in|authentication|authenticated|cookies?)\b/.test(
      text,
    ) ||
    /\b(?:members?[- ]only|age[- ]restricted|confirm your age)\b/.test(text)
  ) {
    return "This download needs login cookies. Sign in and configure browser cookies, then try again.";
  }
  if (
    /\b(?:captcha|cloudflare|forbidden|access denied|too many requests|rate[- ]?limit(?:ed)?|automated requests?|unusual traffic|bot detection)\b/.test(
      text,
    ) ||
    /\bhttp(?: error)?\s*403\b/.test(text) ||
    /\bhttp(?: error)?\s*429\b/.test(text)
  ) {
    return "The site is rate-limiting or blocking automated access. Try again later or use login cookies.";
  }
  if (
    /\b(?:no space left on device|disk full|not enough (?:free )?space|quota exceeded|errno\s*28)\b/.test(
      text,
    )
  ) {
    return "There is not enough disk space to save this download. Free space and try again.";
  }
  if (
    /\b(?:permission denied|read-only file system|file name too long|no such file or directory)\b/.test(
      text,
    ) ||
    /\b(?:cannot|could not|failed|unable)\s+(?:to\s+)?(?:open|write|save)\b.*\b(?:file|path|directory|destination|output)\b/.test(
      text,
    ) ||
    /\b(?:file|path|directory|destination|output)\b.*\b(?:cannot|could not|failed|unable)\s+(?:to\s+)?(?:open|write|save)\b/.test(
      text,
    )
  ) {
    return "Cannot save the download. Check that the destination exists and is writable, then try again.";
  }
  if (FRIENDLY_NETWORK_FAILURE_PATTERNS.some((pattern) => pattern.test(text))) {
    return "A temporary network problem interrupted the download. Check your connection and try again.";
  }
  if (
    /\b(?:unsupported url|no suitable extractor|not a valid url|extractor.*(?:not found|unsupported))\b/.test(
      text,
    ) ||
    /\b(?:requested|selected) format\b.*\bnot available\b/.test(text) ||
    /\bno (?:video|audio) formats? found\b/.test(text) ||
    /\bformat\b.*\bnot available\b/.test(text)
  ) {
    return "This URL or format is not supported. Try another URL or choose a different format.";
  }
  return conciseFailureFallback(
    lastStderrLine ?? recentStderrLines[recentStderrLines.length - 1] ?? null,
  );
}

/**
 * Overlay partial network options onto a base set, keeping the base value
 * for any field that is missing or out of range. Used both for applying
 * settings changes and for per-job snapshots over the global options.
 */
function sanitizeNetworkOptions(
  overrides: Partial<NetworkOptions> | null | undefined,
  base: NetworkOptions,
): NetworkOptions {
  const retries = overrides?.retries;
  const concurrentFragments = overrides?.concurrentFragments;
  return {
    rateLimit:
      typeof overrides?.rateLimit === "string"
        ? overrides.rateLimit.trim()
        : base.rateLimit,
    retries:
      typeof retries === "number" &&
      Number.isInteger(retries) &&
      retries >= 0 &&
      retries <= MAX_NETWORK_RETRIES
        ? retries
        : base.retries,
    concurrentFragments:
      typeof concurrentFragments === "number" &&
      Number.isInteger(concurrentFragments) &&
      concurrentFragments >= 1 &&
      concurrentFragments <= MAX_CONCURRENT_FRAGMENTS
        ? concurrentFragments
        : base.concurrentFragments,
    proxy:
      typeof overrides?.proxy === "string"
        ? overrides.proxy.trim()
        : base.proxy,
  };
}

export function automaticRetryAttempts(retries: number): number {
  if (!Number.isFinite(retries) || retries <= 0) return 0;
  return Math.min(MAX_AUTO_RETRY_ATTEMPTS, Math.floor(retries));
}

export function retryDelayMs(attempt: number): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  return AUTO_RETRY_BASE_DELAY_MS * 2 ** (safeAttempt - 1);
}

export function retryableFailureReason(
  exitCode: number | null,
  lastLine: string | null,
  recentLines: string[],
): string | null {
  if (exitCode === 0) return null;
  const haystack = [lastLine, ...recentLines.slice(-12)].filter(Boolean).join("\n");
  if (!haystack) return exitCode === null ? "download process crashed" : null;
  for (const pattern of RETRYABLE_FAILURE_PATTERNS) {
    if (pattern.test(haystack)) return "temporary network issue";
  }
  return exitCode === null ? "download process crashed" : null;
}

export class Manager {
  private jobs = new Map<string, Job>();
  private running = new Map<string, RunningJob>();
  private jobRuns = new Map<string, Promise<void>>();
  private progressEmits = new Map<
    string,
    { lastEmitMs: number; timer: NodeJS.Timeout | null }
  >();
  private queue: string[] = [];
  private maxConcurrent: number;
  private activeCount = 0;
  private ytdlp: YtdlpBin;
  private emit: Emit;
  private db: JobsDb | null;
  private downloadArchivePath: string | null = null;
  private useDownloadArchive = false;
  private network: NetworkOptions = {
    rateLimit: "",
    retries: 10,
    concurrentFragments: 1,
    proxy: "",
  };

  constructor(
    ytdlp: YtdlpBin,
    maxConcurrent: number,
    emit: Emit,
    db: JobsDb | null = null,
  ) {
    this.ytdlp = ytdlp;
    this.maxConcurrent = maxConcurrent;
    this.emit = emit;
    this.db = db;
    if (db) {
      const restoredQueue: Job[] = [];
      for (const j of db.loadAll()) {
        const wasQueued = j.state === "queued";
        if (!isTerminal(j.state) && !wasQueued) {
          j.state = "paused";
          j.error = "Interrupted before completion. Resume to continue.";
          j.progress.speedBps = null;
          j.progress.etaSeconds = null;
          db.upsert(j);
        }
        this.jobs.set(j.id, j);
        if (wasQueued) restoredQueue.push(j);
      }
      this.queue = restoredQueue
        .sort((a, b) => {
          const aq = a.queuePosition ?? Number.MAX_SAFE_INTEGER;
          const bq = b.queuePosition ?? Number.MAX_SAFE_INTEGER;
          if (aq !== bq) return aq - bq;
          return a.createdAt - b.createdAt;
        })
        .map((j) => j.id);
      this.persistQueuePositions();
    }
  }

  setDownloadArchive(enabled: boolean, archivePath: string): void {
    this.useDownloadArchive = enabled;
    this.downloadArchivePath = archivePath;
  }

  setNetworkOptions(opts: Partial<NetworkOptions>): void {
    this.network = sanitizeNetworkOptions(opts, this.network);
  }

  setCookiesFromBrowser(browser: string | null): void {
    this.ytdlp.setCookiesFromBrowser(browser);
  }

  setMaxConcurrent(n: number): void {
    if (!Number.isFinite(n) || n < 1) return;
    this.maxConcurrent = Math.floor(n);
    this.tick();
  }

  /** Start jobs restored from the persisted queue after startup configuration is applied. */
  start(): void {
    this.tick();
  }

  listJobs(): Job[] {
    return [...this.jobs.values()];
  }

  queuedIds(): string[] {
    return [...this.queue];
  }

  /**
   * Replace the queued order after validating it is a permutation of the
   * currently queued jobs. The DB update is transactional, so the returned
   * order is the same order persisted by the manager.
   */
  reorderQueue(ids: string[]): string[] {
    if (!Array.isArray(ids)) throw new Error("Queue order must be an array");
    if (ids.some((id) => typeof id !== "string")) {
      throw new Error("Queue order must contain job ids");
    }

    const current = this.queue;
    const currentSet = new Set(current);
    const requestedSet = new Set(ids);
    const isExactPermutation =
      ids.length === current.length &&
      requestedSet.size === ids.length &&
      requestedSet.size === currentSet.size &&
      ids.every((id) => currentSet.has(id));
    if (!isExactPermutation) {
      throw new Error("Queue order must contain exactly the currently queued jobs");
    }

    const persistedDb = this.db as
      | (JobsDb & { setQueueOrder?: (orderedIds: string[]) => void })
      | null;
    if (persistedDb?.setQueueOrder) {
      persistedDb.setQueueOrder([...ids]);
    }

    this.queue = [...ids];
    // The transactional helper already persisted positions; otherwise fall
    // back to per-job upserts (test doubles and older embedders).
    this.syncQueuePositions(!persistedDb?.setQueueOrder);
    return [...this.queue];
  }

  unfinishedCount(): number {
    return this.listJobs().filter((j) =>
      j.state === "running" ||
      j.state === "pausing" ||
      j.state === "paused" ||
      j.state === "queued"
    ).length;
  }

  enqueue(spec: JobSpec): string {
    const job: Job = {
      id: randomUUID(),
      spec,
      state: "queued",
      progress: emptyProgress(),
      error: null,
      logTail: [],
      outputFile: null,
      queuePosition: null,
      createdAt: Date.now(),
      finishedAt: null,
    };
    this.jobs.set(job.id, job);
    this.queue.push(job.id);
    this.persistQueuePositions();
    this.db?.upsert(job);
    this.emitState(job.id, "queued", null);
    setImmediate(() => this.tick());
    return job.id;
  }

  pause(id: string): void {
    const job = this.jobs.get(id);
    if (!job) return;
    const rj = this.running.get(id);
    if (rj) {
      if (rj.pauseRequested) return;
      rj.pauseRequested = true;
      job.progress.speedBps = null;
      job.progress.etaSeconds = null;
      if (rj.retryTimer && rj.wakeRetryWait) {
        rj.wakeRetryWait();
      }
      if (rj.proc) {
        rj.proc.kill("SIGTERM");
      }
      this.setJobState(id, "pausing", null);
      return;
    }
    if (job.state === "queued") {
      const idx = this.queue.indexOf(id);
      if (idx >= 0) this.queue.splice(idx, 1);
      this.persistQueuePositions();
      this.setJobState(id, "paused", null);
    }
  }

  pauseAll(): void {
    const ids = this.listJobs()
      .filter((j) => j.state === "running" || j.state === "queued")
      .map((j) => j.id);
    for (const id of ids) this.pause(id);
  }

  resume(id: string): void {
    const job = this.jobs.get(id);
    if (!job || job.state !== "paused") return;
    job.finishedAt = null;
    job.error = null;
    job.progress.speedBps = null;
    job.progress.etaSeconds = null;
    if (!this.queue.includes(id)) this.queue.push(id);
    this.persistQueuePositions();
    this.setJobState(id, "queued", null);
    this.tick();
  }

  cancel(id: string): void {
    const rj = this.running.get(id);
    if (rj) {
      rj.cancelRequested = true;
      if (rj.retryTimer) {
        clearTimeout(rj.retryTimer);
        rj.retryTimer = null;
      }
      if (rj.wakeRetryWait) {
        rj.wakeRetryWait();
        rj.wakeRetryWait = null;
      }
      if (rj.proc) {
        rj.proc.kill("SIGKILL");
      } else {
        this.setJobState(id, "cancelled", null);
      }
      return;
    }
    const idx = this.queue.indexOf(id);
    if (idx >= 0) {
      this.queue.splice(idx, 1);
      this.persistQueuePositions();
    }
    this.setJobState(id, "cancelled", null);
  }

  async cancelUnfinishedAndWait(): Promise<void> {
    const ids = this.listJobs()
      .filter((j) =>
        j.state === "running" ||
        j.state === "pausing" ||
        j.state === "paused" ||
        j.state === "queued"
      )
      .map((j) => j.id);
    for (const id of ids) this.cancel(id);
    await Promise.allSettled([...this.jobRuns.values()]);
  }

  remove(id: string): void {
    this.cancel(id);
    this.flushProgress(id);
    this.jobs.delete(id);
    this.persistQueuePositions();
    this.db?.delete(id);
  }

  clearTerminalHistory(): number {
    const terminalIds = [...this.jobs.values()]
      .filter((job) => isTerminal(job.state))
      .map((job) => job.id);
    const historyDb = this.db as
      | (JobsDb & { deleteTerminalJobs?: () => number })
      | null;
    historyDb?.deleteTerminalJobs?.();
    for (const id of terminalIds) this.jobs.delete(id);
    return terminalIds.length;
  }

  pruneTerminalHistory(cutoffMs: number): number {
    if (!Number.isFinite(cutoffMs)) {
      throw new Error("cutoffMs must be a finite number");
    }
    const terminalIds = [...this.jobs.values()]
      .filter(
        (job) =>
          isTerminal(job.state) &&
          job.finishedAt !== null &&
          job.finishedAt < cutoffMs,
      )
      .map((job) => job.id);
    const historyDb = this.db as
      | (JobsDb & { deleteTerminalJobsBefore?: (cutoff: number) => number })
      | null;
    historyDb?.deleteTerminalJobsBefore?.(cutoffMs);
    for (const id of terminalIds) this.jobs.delete(id);
    return terminalIds.length;
  }

  retry(id: string): string {
    const job = this.jobs.get(id);
    if (!job) throw new Error("Job not found");
    if (!isTerminal(job.state)) {
      throw new Error("Cannot retry an active job");
    }
    return this.enqueue({ ...job.spec, extraArgs: [...job.spec.extraArgs] });
  }

  private tick(): void {
    let started = false;
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const id = this.queue.shift()!;
      started = true;
      this.activeCount++;
      const run = this.runJob(id).finally(() => {
        this.activeCount--;
        this.jobRuns.delete(id);
        this.flushProgress(id);
        this.tick();
      });
      this.jobRuns.set(id, run);
    }
    if (started) this.persistQueuePositions();
  }

  private async runJob(id: string): Promise<void> {
    const job = this.jobs.get(id);
    if (!job) return;

    let binPath: string;
    try {
      const info = await this.ytdlp.ensure(false);
      binPath = info.path;
    } catch (e) {
      this.setJobState(id, "failed", `yt-dlp not available: ${e}`);
      return;
    }
    if (
      job.state === "cancelled" ||
      job.state === "pausing" ||
      job.state === "paused"
    ) {
      return;
    }

    const rj: RunningJob = {
      proc: null,
      pauseRequested: false,
      cancelRequested: false,
      retryTimer: null,
      wakeRetryWait: null,
      attempt: 0,
      tracker: newStreamTracker(),
    };
    this.running.set(id, rj);
    this.setJobState(id, "running", null);
    // Resolve once per job so a settings change cannot alter a retry already
    // in progress. Legacy specs without networkOptions use current globals.
    const jobNetwork = this.networkForSpec(job.spec);
    const retryLimit = automaticRetryAttempts(jobNetwork.retries);

    let finalState: JobState = "failed";
    let err: string | null = "yt-dlp exited with non-zero status";
    let lastFailureLine: string | null = null;
    let recentFailureLines: string[] = [];
    let lastExitCode: number | null = 1;
    try {
      for (let attempt = 0; ; attempt++) {
        rj.attempt = attempt + 1;
        const { exitCode, lastStderrLine, recentStderrLines } =
          await this.runAttempt(id, binPath, rj, jobNetwork);
        if (rj.cancelRequested) {
          finalState = "cancelled";
          err = null;
          break;
        }
        if (rj.pauseRequested) {
          finalState = "paused";
          err = null;
          break;
        }
        if (exitCode === 0) {
          finalState = "completed";
          err = null;
          break;
        }
        lastFailureLine = lastStderrLine;
        recentFailureLines = recentStderrLines;
        lastExitCode = exitCode;
        const retryReason =
          attempt < retryLimit
            ? retryableFailureReason(exitCode, lastStderrLine, job.logTail)
            : null;
        if (!retryReason) {
          finalState = "failed";
          break;
        }
        const delay = retryDelayMs(attempt + 1);
        this.appendLog(
          id,
          `[fetchlane] ${retryReason}; retrying in ${Math.round(delay / 1000)}s (attempt ${attempt + 2}/${retryLimit + 1})`,
        );
        if (!(await this.waitForRetryDelay(rj, delay))) {
          finalState = rj.pauseRequested ? "paused" : "cancelled";
          err = null;
          break;
        }
      }
    } finally {
      this.running.delete(id);
    }
    if (finalState === "failed") {
      err = classifyDownloadFailure(
        lastFailureLine,
        recentFailureLines,
        lastExitCode,
      );
    }
    this.setJobState(id, finalState, err);
  }

  private buildArgs(
    spec: JobSpec,
    network: NetworkOptions = this.networkForSpec(spec),
  ): string[] {
    const args: string[] = [
      "--newline",
      "--no-colors",
      "--progress",
      "--progress-template",
      PROGRESS_TEMPLATE,
      "--no-simulate",
      "-P",
      spec.outputDir,
    ];
    if (spec.format) args.push("-f", spec.format);
    if (spec.outputTemplate) args.push("-o", spec.outputTemplate);
    if (spec.playlistItems && spec.playlistItems.trim()) {
      args.push("--playlist-items", spec.playlistItems.trim());
    }
    for (const a of this.ytdlp.cookiesArgs()) args.push(a);
    if (this.useDownloadArchive && this.downloadArchivePath) {
      args.push("--download-archive", this.downloadArchivePath);
    }
    if (network.rateLimit.trim()) {
      args.push("--limit-rate", network.rateLimit.trim());
    }
    if (network.proxy.trim()) {
      args.push("--proxy", network.proxy.trim());
    }
    args.push("--retries", String(network.retries));
    args.push("--fragment-retries", String(network.retries));
    if (network.concurrentFragments > 1) {
      args.push("-N", String(network.concurrentFragments));
    }
    for (const a of spec.extraArgs) args.push(a);
    args.push(spec.url);
    return args;
  }

  private async runAttempt(
    id: string,
    binPath: string,
    rj: RunningJob,
    network: NetworkOptions = this.network,
  ): Promise<AttemptResult> {
    const job = this.jobs.get(id);
    if (!job) {
      return {
        exitCode: null,
        lastStderrLine: "Job not found",
        recentStderrLines: ["Job not found"],
      };
    }
    // Each attempt restarts yt-dlp's per-stream reporting from scratch.
    rj.tracker = newStreamTracker();
    const proc = spawn(binPath, this.buildArgs(job.spec, network), {
      stdio: ["ignore", "pipe", "pipe"],
    });
    rj.proc = proc;

    let stdoutBuf = "";
    let stderrBuf = "";
    let lastStderrLine: string | null = null;
    const recentStderrLines: string[] = [];
    const rememberStderr = (line: string): void => {
      recentStderrLines.push(line);
      if (recentStderrLines.length > RECENT_STDERR_MAX_LINES) {
        recentStderrLines.splice(
          0,
          recentStderrLines.length - RECENT_STDERR_MAX_LINES,
        );
      }
    };
    proc.stdout!.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString();
      const lines = stdoutBuf.split("\n");
      stdoutBuf = lines.pop()!;
      for (const line of lines) this.handleLine(id, line);
    });
    proc.stderr!.on("data", (chunk: Buffer) => {
      stderrBuf += chunk.toString();
      const lines = stderrBuf.split("\n");
      stderrBuf = lines.pop()!;
      for (const line of lines) {
        const normalized = this.handleLine(id, line);
        if (normalized && !parseProgressLine(normalized)) {
          lastStderrLine = normalized;
          rememberStderr(normalized);
        }
      }
    });

    const exitCode = await new Promise<number | null>((resolve) => {
      proc.on("close", (code) => resolve(code));
      proc.on("error", () => resolve(null));
    });
    rj.proc = null;
    if (stdoutBuf) this.handleLine(id, stdoutBuf);
    if (stderrBuf) {
      const normalized = this.handleLine(id, stderrBuf);
      if (normalized && !parseProgressLine(normalized)) {
        lastStderrLine = normalized;
        rememberStderr(normalized);
      }
    }
    return { exitCode, lastStderrLine, recentStderrLines };
  }

  private waitForRetryDelay(rj: RunningJob, delayMs: number): Promise<boolean> {
    if (rj.cancelRequested || rj.pauseRequested) return Promise.resolve(false);
    return new Promise((resolve) => {
      const finish = (ok: boolean) => {
        if (rj.retryTimer) {
          clearTimeout(rj.retryTimer);
          rj.retryTimer = null;
        }
        rj.wakeRetryWait = null;
        resolve(ok);
      };
      rj.wakeRetryWait = () =>
        finish(!rj.cancelRequested && !rj.pauseRequested);
      rj.retryTimer = setTimeout(
        () => finish(!rj.cancelRequested && !rj.pauseRequested),
        delayMs,
      );
    });
  }

  private handleLine(id: string, raw: string): string | null {
    const job = this.jobs.get(id);
    if (!job) return null;
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (!line.trim()) return null;
    const progress = parseProgressLine(line);
    if (progress) {
      const rj = this.running.get(id);
      job.progress = rj ? accumulateProgress(rj.tracker, progress) : progress;
      this.emitProgress(id);
    } else {
      const outPath = parseOutputPath(line);
      if (outPath) {
        job.outputFile = outPath;
        this.db?.upsert(job);
      }
      // ffmpeg work emits no PROGRESS lines; surface it as a stage so the
      // UI can say "merging" instead of sitting silently at ~100%.
      const rj = this.running.get(id);
      if (
        rj &&
        job.progress.stage !== "processing" &&
        POSTPROCESS_LINE_RE.test(line)
      ) {
        // Keep the tracker in the same stage so stray progress lines from
        // auxiliary downloads (thumbnails, subtitles) don't flip it back.
        rj.tracker.stage = "processing";
        job.progress = {
          ...job.progress,
          stage: "processing",
          speedBps: null,
          etaSeconds: null,
        };
        this.emitProgress(id);
      }
      this.appendLog(id, line);
    }
    return line;
  }

  /**
   * Coalesce job://progress emits per job so yt-dlp's line-per-tick output
   * does not flood IPC. The latest progress always reaches the renderer:
   * either immediately or via a trailing timer that reads job.progress when
   * it fires.
   */
  private emitProgress(id: string): void {
    let throttle = this.progressEmits.get(id);
    if (!throttle) {
      throttle = { lastEmitMs: 0, timer: null };
      this.progressEmits.set(id, throttle);
    }
    if (throttle.timer) return;
    const elapsed = Date.now() - throttle.lastEmitMs;
    if (elapsed >= PROGRESS_EMIT_INTERVAL_MS) {
      this.sendProgress(id, throttle);
      return;
    }
    throttle.timer = setTimeout(() => {
      throttle.timer = null;
      this.sendProgress(id, throttle);
    }, PROGRESS_EMIT_INTERVAL_MS - elapsed);
  }

  private sendProgress(
    id: string,
    throttle: { lastEmitMs: number; timer: NodeJS.Timeout | null },
  ): void {
    const job = this.jobs.get(id);
    if (!job) return;
    throttle.lastEmitMs = Date.now();
    this.emit("job://progress", { id, progress: job.progress });
  }

  /** Emit any pending throttled progress and drop the job's throttle state. */
  private flushProgress(id: string): void {
    const throttle = this.progressEmits.get(id);
    if (!throttle) return;
    if (throttle.timer) {
      clearTimeout(throttle.timer);
      throttle.timer = null;
      this.sendProgress(id, throttle);
    }
    this.progressEmits.delete(id);
  }

  private appendLog(id: string, line: string): void {
    const job = this.jobs.get(id);
    if (!job) return;
    job.logTail.push(line);
    if (job.logTail.length > LOG_TAIL_MAX) {
      job.logTail.splice(0, job.logTail.length - LOG_TAIL_MAX);
    }
    this.emit("job://log", { id, line });
  }

  private setJobState(id: string, state: JobState, error: string | null): void {
    const job = this.jobs.get(id);
    if (job) {
      job.state = state;
      job.error = error;
      if (isTerminal(state)) {
        job.finishedAt = Date.now();
      } else {
        job.finishedAt = null;
      }
      this.db?.upsert(job);
    }
    this.emitState(id, state, error);
  }

  private networkForSpec(spec: JobSpec): NetworkOptions {
    return sanitizeNetworkOptions(spec.networkOptions, this.network);
  }

  private persistQueuePositions(): void {
    this.syncQueuePositions(true);
  }

  private syncQueuePositions(persist: boolean): void {
    const positions = new Map(this.queue.map((id, index) => [id, index]));
    const changed: Job[] = [];
    for (const job of this.jobs.values()) {
      const nextPosition = positions.get(job.id) ?? null;
      if (job.queuePosition === nextPosition) continue;
      job.queuePosition = nextPosition;
      changed.push(job);
    }
    if (persist && changed.length) {
      const batchDb = this.db as
        | (JobsDb & { upsertMany?: (jobs: Job[]) => void })
        | null;
      if (batchDb?.upsertMany) {
        batchDb.upsertMany(changed);
      } else {
        for (const job of changed) this.db?.upsert(job);
      }
    }
    for (const job of changed) this.emitState(job.id, job.state, job.error);
  }

  private emitState(id: string, state: JobState, error: string | null): void {
    const job = this.jobs.get(id);
    this.emit("job://state", {
      id,
      state,
      error,
      outputFile: job?.outputFile ?? null,
      queuePosition: job?.queuePosition ?? null,
      finishedAt: job?.finishedAt ?? null,
    });
  }
}
