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

export type JobState =
  | "queued"
  | "running"
  | "pausing"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export interface Progress {
  downloadedBytes: number | null;
  totalBytes: number | null;
  totalBytesEstimate: number | null;
  speedBps: number | null;
  etaSeconds: number | null;
  percent: number | null;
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
}

export interface NetworkOptions {
  rateLimit: string;
  retries: number;
  concurrentFragments: number;
  proxy: string;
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

export function mergeProgress(prev: Progress, next: Progress): Progress {
  const isNewTransfer =
    prev.downloadedBytes !== null &&
    next.downloadedBytes !== null &&
    next.downloadedBytes < prev.downloadedBytes;

  if (isNewTransfer) {
    return withComputedPercent(next);
  }

  const downloadedBytes = next.downloadedBytes ?? prev.downloadedBytes;
  const totalBytes = next.totalBytes ?? prev.totalBytes;
  const totalBytesEstimate =
    next.totalBytesEstimate ?? prev.totalBytesEstimate;
  const speedBps = next.speedBps;
  const etaSeconds = next.etaSeconds;
  return withComputedPercent({
    downloadedBytes,
    totalBytes,
    totalBytesEstimate,
    speedBps,
    etaSeconds,
    percent: null,
  });
}

function withComputedPercent(progress: Progress): Progress {
  const { downloadedBytes, totalBytes, totalBytesEstimate } = progress;
  const basis = totalBytes ?? totalBytesEstimate;
  const percent =
    downloadedBytes !== null && basis !== null && basis > 0
      ? (downloadedBytes / basis) * 100
      : null;
  return {
    ...progress,
    percent,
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
}

interface AttemptResult {
  exitCode: number | null;
  lastStderrLine: string | null;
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
    this.network = {
      rateLimit: opts.rateLimit ?? this.network.rateLimit,
      retries:
        typeof opts.retries === "number" && opts.retries >= 0
          ? Math.floor(opts.retries)
          : this.network.retries,
      concurrentFragments:
        typeof opts.concurrentFragments === "number" &&
        opts.concurrentFragments >= 1
          ? Math.floor(opts.concurrentFragments)
          : this.network.concurrentFragments,
      proxy: opts.proxy ?? this.network.proxy,
    };
  }

  setCookiesFromBrowser(browser: string | null): void {
    this.ytdlp.setCookiesFromBrowser(browser);
  }

  setMaxConcurrent(n: number): void {
    if (!Number.isFinite(n) || n < 1) return;
    this.maxConcurrent = Math.floor(n);
    this.tick();
  }

  listJobs(): Job[] {
    return [...this.jobs.values()];
  }

  queuedIds(): string[] {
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
    this.tick();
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
    this.jobs.delete(id);
    this.persistQueuePositions();
    this.db?.delete(id);
  }

  retry(id: string): string {
    const job = this.jobs.get(id);
    if (!job) throw new Error("Job not found");
    if (
      job.state === "running" ||
      job.state === "pausing" ||
      job.state === "paused"
    ) {
      throw new Error("Cannot retry an active job");
    }
    return this.enqueue({ ...job.spec, extraArgs: [...job.spec.extraArgs] });
  }

  private tick(): void {
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const id = this.queue.shift()!;
      this.persistQueuePositions();
      this.activeCount++;
      const run = this.runJob(id).finally(() => {
        this.activeCount--;
        this.jobRuns.delete(id);
        this.tick();
      });
      this.jobRuns.set(id, run);
    }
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
    };
    this.running.set(id, rj);
    this.setJobState(id, "running", null);
    const retryLimit = automaticRetryAttempts(this.network.retries);

    let finalState: JobState = "failed";
    let err: string | null = "yt-dlp exited with non-zero status";
    try {
      for (let attempt = 0; ; attempt++) {
        rj.attempt = attempt + 1;
        const { exitCode, lastStderrLine } = await this.runAttempt(
          id,
          binPath,
          rj,
        );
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
        err = lastStderrLine ?? "yt-dlp exited with non-zero status";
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
    this.setJobState(id, finalState, err);
  }

  private buildArgs(spec: JobSpec): string[] {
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
    if (this.network.rateLimit.trim()) {
      args.push("--limit-rate", this.network.rateLimit.trim());
    }
    if (this.network.proxy.trim()) {
      args.push("--proxy", this.network.proxy.trim());
    }
    args.push("--retries", String(this.network.retries));
    args.push("--fragment-retries", String(this.network.retries));
    if (this.network.concurrentFragments > 1) {
      args.push("-N", String(this.network.concurrentFragments));
    }
    for (const a of spec.extraArgs) args.push(a);
    args.push(spec.url);
    return args;
  }

  private async runAttempt(
    id: string,
    binPath: string,
    rj: RunningJob,
  ): Promise<AttemptResult> {
    const job = this.jobs.get(id);
    if (!job) return { exitCode: null, lastStderrLine: "Job not found" };
    const proc = spawn(binPath, this.buildArgs(job.spec), {
      stdio: ["ignore", "pipe", "pipe"],
    });
    rj.proc = proc;

    let stdoutBuf = "";
    let stderrBuf = "";
    let lastStderrLine: string | null = null;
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
      }
    }
    return { exitCode, lastStderrLine };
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
      job.progress = mergeProgress(job.progress, progress);
      this.emit("job://progress", { id, progress: job.progress });
    } else {
      const outPath = parseOutputPath(line);
      if (outPath) {
        job.outputFile = outPath;
        this.db?.upsert(job);
      }
      this.appendLog(id, line);
    }
    return line;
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

  private persistQueuePositions(): void {
    const queued = new Set(this.queue);
    for (const job of this.jobs.values()) {
      const nextPosition = queued.has(job.id)
        ? this.queue.indexOf(job.id)
        : null;
      if (job.queuePosition === nextPosition) continue;
      job.queuePosition = nextPosition;
      this.db?.upsert(job);
    }
  }

  private emitState(id: string, state: JobState, error: string | null): void {
    const job = this.jobs.get(id);
    this.emit("job://state", {
      id,
      state,
      error,
      outputFile: job?.outputFile ?? null,
    });
  }
}
