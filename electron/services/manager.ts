import { randomUUID } from "crypto";
import type { YtdlpBin } from "./ytdlp";
import type { JobsDb } from "./db";
import {
  DEFAULT_NETWORK_OPTIONS,
  MAX_CONCURRENT_FRAGMENTS,
  MAX_NETWORK_RETRIES,
  isTerminal,
  type Job,
  type JobSpec,
  type JobState,
  type NetworkOptions,
} from "./manager.types";
import {
  accumulateProgress,
  emptyProgress,
  newStreamTracker,
  parseOutputPath,
  parseProgressLine,
} from "./download-progress";
import { buildDownloadArgs } from "./ytdlp-args";
import { runYtdlpAttempt, type AttemptResult } from "./job-runner";
import { terminateProcessTree, type TerminationSignal } from "./process-tree";
import {
  automaticRetryAttempts,
  classifyDownloadFailure,
  retryDelayMs,
  retryableFailureReason,
} from "./download-failure";
import { discardDirectDownload } from "./direct-download-file";
import type { DirectDownloadCheckpoint } from "./direct-download.types";
import { supportsNativeDirectNetwork } from "./direct-download-network";
import { discardHlsDownload } from "./hls-download-file";
import type {
  HlsDownloadCheckpoint,
  HlsRequestSession,
} from "./hls-download.types";
import { ManagerEvents } from "./manager-events";
import { parseDirectProxyUrl } from "../core/direct-network";
import type { RunningJob } from "./manager-runtime.types";
import { runDirectAttempts, runHlsAttempts } from "./native-job-runner";

const FORCE_KILL_GRACE_MS = 5_000;
const POSTPROCESS_LINE_RE =
  /^\[(?:Merger|ExtractAudio|VideoConvertor|VideoRemuxer|Fixup[^\]]*|EmbedThumbnail|EmbedSubtitle|Metadata|SponsorBlock|ModifyChapters|SplitChapters)\]/;

type Emit = (channel: string, data: unknown) => void;

interface PreparedJobRun {
  runningJob: RunningJob;
  network: NetworkOptions;
  retryLimit: number;
}

interface DirectJobRunPreparation extends PreparedJobRun {
  engine: "direct";
}

interface HlsJobRunPreparation extends PreparedJobRun {
  engine: "hls";
}

interface YtdlpJobRunPreparation extends PreparedJobRun {
  engine: "ytdlp";
  binPath: string;
}

type JobRunPreparation =
  | DirectJobRunPreparation
  | HlsJobRunPreparation
  | YtdlpJobRunPreparation;

interface JobRunOutcome {
  state: JobState;
  error: string | null;
  lastFailureLine: string | null;
  recentFailureLines: string[];
  lastExitCode: number | null;
}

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
    proxy: sanitizedProxy(overrides?.proxy, base.proxy),
  };
}

function sanitizedProxy(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const proxy = value.trim();
  try {
    parseDirectProxyUrl(proxy);
    return proxy;
  } catch {
    return fallback;
  }
}

export class Manager {
  private jobs = new Map<string, Job>();
  private running = new Map<string, RunningJob>();
  private jobRuns = new Map<string, Promise<void>>();
  private directCheckpoints = new Map<string, DirectDownloadCheckpoint>();
  private hlsCheckpoints = new Map<string, HlsDownloadCheckpoint>();
  private queue: string[] = [];
  private maxConcurrent: number;
  private activeCount = 0;
  private ytdlp: YtdlpBin;
  private db: JobsDb | null;
  private updates: ManagerEvents;
  private hlsRequestSession?: HlsRequestSession;
  private network: NetworkOptions = { ...DEFAULT_NETWORK_OPTIONS };

  constructor(
    ytdlp: YtdlpBin,
    maxConcurrent: number,
    emit: Emit,
    db: JobsDb | null = null,
    hlsRequestSession?: HlsRequestSession,
  ) {
    this.ytdlp = ytdlp;
    this.maxConcurrent = maxConcurrent;
    this.db = db;
    this.hlsRequestSession = hlsRequestSession;
    this.updates = new ManagerEvents(this.jobs, emit, db);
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

  setNetworkOptions(opts: Partial<NetworkOptions>): void {
    this.network = sanitizeNetworkOptions(opts, this.network);
  }

  setMaxConcurrent(n: number): void {
    if (!Number.isFinite(n) || n < 1) return;
    this.maxConcurrent = Math.floor(n);
    this.tick();
  }

  start(): void {
    this.tick();
  }

  listJobs(): Job[] {
    return [...this.jobs.values()];
  }

  queuedIds(): string[] {
    return [...this.queue];
  }

  reorderQueue(ids: string[]): string[] {
    const requestedSet = new Set(ids);
    if (requestedSet.size !== ids.length) {
      throw new Error("Queue order cannot repeat the same job");
    }
    const unknown = ids.find((id) => !this.jobs.has(id));
    if (unknown) {
      throw new Error("Queue order contains an unknown job");
    }

    const queuedSet = new Set(this.queue);
    const requested = ids.filter((id) => queuedSet.has(id));
    const slots: number[] = [];
    this.queue.forEach((id, index) => {
      if (requestedSet.has(id)) slots.push(index);
    });
    const reordered = [...this.queue];
    slots.forEach((slot, index) => {
      reordered[slot] = requested[index]!;
    });

    this.db?.setQueueOrder([...reordered]);
    this.queue = reordered;
    this.syncQueuePositions(false);
    return [...this.queue];
  }

  private unfinishedJobs(): Job[] {
    return this.listJobs().filter((j) => !isTerminal(j.state));
  }

  unfinishedCount(): number {
    return this.unfinishedJobs().length;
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
    this.updates.emitState(job.id, "queued", null);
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
      this.stopRunningJob(rj, "SIGTERM");
      this.updates.setState(id, "pausing", null);
      return;
    }
    if (job.state === "queued") {
      const idx = this.queue.indexOf(id);
      if (idx >= 0) this.queue.splice(idx, 1);
      this.db?.setQueueOrder([...this.queue]);
      this.persistQueuePositions();
      this.updates.setState(id, "paused", null);
    }
  }

  pauseAll(): void {
    const ids = this.listJobs()
      .filter((j) => j.state === "running" || j.state === "queued")
      .map((j) => j.id);
    for (const id of ids) this.pause(id);
  }

  // Retrying in place keeps the job ID, which is what lets a native download pick
  // its checkpoint back up instead of restarting from the first segment.
  retry(id: string): void {
    const job = this.jobs.get(id);
    if (job?.state !== "failed") return;
    this.requeue(id, job);
  }

  resume(id: string): void {
    const job = this.jobs.get(id);
    if (job?.state !== "paused") return;
    this.requeue(id, job);
  }

  private requeue(id: string, job: Job): void {
    job.finishedAt = null;
    job.error = null;
    job.progress.speedBps = null;
    job.progress.etaSeconds = null;
    if (!this.queue.includes(id)) this.queue.push(id);
    this.persistQueuePositions();
    this.updates.setState(id, "queued", null);
    this.tick();
  }

  cancel(id: string): void {
    const job = this.jobs.get(id);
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
      if (rj.proc || rj.abortController) {
        this.stopRunningJob(rj, "SIGKILL");
      } else {
        this.updates.setState(id, "cancelled", null);
      }
      return;
    }
    const idx = this.queue.indexOf(id);
    if (idx >= 0) {
      this.queue.splice(idx, 1);
      this.db?.setQueueOrder([...this.queue]);
      this.persistQueuePositions();
    }
    if (job?.spec.downloadEngine === "direct") {
      void this.discardDirectCheckpoint(id);
    } else if (job?.spec.downloadEngine === "hls") {
      void this.discardHlsCheckpoint(id);
    }
    this.updates.setState(id, "cancelled", null);
  }

  async cancelUnfinishedAndWait(): Promise<void> {
    for (const job of this.unfinishedJobs()) this.cancel(job.id);
    await Promise.allSettled([...this.jobRuns.values()]);
  }

  remove(id: string): void {
    this.cancel(id);
    this.updates.flushProgress(id);
    this.jobs.delete(id);
    this.persistQueuePositions();
    this.db?.delete(id);
  }

  clearTerminalHistory(): number {
    const terminalIds = [...this.jobs.values()]
      .filter((job) => isTerminal(job.state))
      .map((job) => job.id);
    this.db?.deleteTerminalJobs();
    for (const id of terminalIds) this.jobs.delete(id);
    void this.discardCheckpoints(terminalIds);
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
    this.db?.deleteTerminalJobsBefore(cutoffMs);
    for (const id of terminalIds) this.jobs.delete(id);
    void this.discardCheckpoints(terminalIds);
    return terminalIds.length;
  }

  // A failed job keeps its partial data so a retry can resume, but an attempt
  // nobody came back to should not hold on to gigabytes indefinitely.
  async pruneStaleDownloadData(cutoffMs: number): Promise<number> {
    if (!Number.isFinite(cutoffMs)) {
      throw new Error("cutoffMs must be a finite number");
    }
    const abandoned = [...this.jobs.values()].filter(
      (job) =>
        job.state === "failed" &&
        job.finishedAt !== null &&
        job.finishedAt < cutoffMs,
    );
    let discarded = 0;
    for (const job of abandoned) {
      // Discarding awaits, so a job retried mid-sweep must keep its data.
      if (this.jobs.get(job.id)?.state !== "failed") continue;
      if (job.spec.downloadEngine === "hls") {
        await this.discardHlsCheckpoint(job.id);
      } else if (job.spec.downloadEngine === "direct") {
        await this.discardDirectCheckpoint(job.id);
      }
      discarded++;
    }
    return discarded;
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
        this.updates.flushProgress(id);
        this.tick();
      });
      this.jobRuns.set(id, run);
    }
    if (started) this.persistQueuePositions();
  }

  private async runJob(id: string): Promise<void> {
    const preparation = await this.prepareJobRun(id);
    if (!preparation) return;
    try {
      if (preparation.engine === "direct") {
        await this.runDirectJob(id, preparation);
        return;
      }
      if (preparation.engine === "hls") {
        await this.runHlsJob(id, preparation);
        return;
      }
      const outcome = await this.runWithRetries(id, preparation);
      this.finalizeJobRun(id, outcome);
    } finally {
      this.running.delete(id);
    }
  }

  private async prepareJobRun(id: string): Promise<JobRunPreparation | null> {
    const job = this.jobs.get(id);
    if (
      !job ||
      job.state === "cancelled" ||
      job.state === "pausing" ||
      job.state === "paused"
    ) {
      return null;
    }

    const network = this.networkForSpec(job.spec);
    const nativeEngine =
      job.spec.downloadEngine === "direct" || job.spec.downloadEngine === "hls"
        ? job.spec.downloadEngine
        : null;
    const useNative =
      nativeEngine !== null &&
      supportsNativeDirectNetwork(network.rateLimit, network.proxy);
    let binPath: string | null = null;
    if (!useNative) {
      try {
        binPath = (await this.ytdlp.ensure()).path;
      } catch (error) {
        this.updates.setState(id, "failed", `yt-dlp not available: ${error}`);
        return null;
      }
      if (job.state !== "queued") return null;
    }
    const runningJob: RunningJob = {
      proc: null,
      abortController: null,
      pauseRequested: false,
      cancelRequested: false,
      retryTimer: null,
      wakeRetryWait: null,
      forceKillTimer: null,
      attempt: 0,
      tracker: newStreamTracker(),
    };
    this.running.set(id, runningJob);
    this.updates.setState(id, "running", null);
    const shared = {
      runningJob,
      network,
      retryLimit: automaticRetryAttempts(network.retries),
    };
    if (useNative) return { ...shared, engine: nativeEngine };
    if (nativeEngine) {
      this.updates.appendLog(
        id,
        "[fetchlane] This network configuration is not supported by the native engine, so Fetchlane is using yt-dlp.",
      );
    }
    return { ...shared, engine: "ytdlp", binPath: binPath! };
  }

  private async runDirectJob(
    id: string,
    { runningJob, network, retryLimit }: DirectJobRunPreparation,
  ): Promise<void> {
    const job = this.jobs.get(id);
    if (!job) {
      this.running.delete(id);
      return;
    }
    let checkpoint =
      this.directCheckpoints.get(id) ?? this.db?.loadDirectDownload(id) ?? null;
    try {
      const outcome = await runDirectAttempts({
        jobId: id,
        spec: job.spec,
        network,
        retryLimit,
        runningJob,
        checkpoint,
        onCheckpoint: (nextCheckpoint) => {
          checkpoint = nextCheckpoint;
          this.directCheckpoints.set(id, nextCheckpoint);
          this.db?.saveDirectDownload(id, nextCheckpoint);
          job.outputFile = nextCheckpoint.outputPath;
          this.db?.upsert(job);
        },
        onProgress: (progress) => {
          job.progress = { ...progress, totalBytesEstimate: null };
          this.updates.emitProgress(id);
        },
        onCompleted: (result) => {
          job.outputFile = result.outputPath;
          job.progress = {
            downloadedBytes: result.downloadedBytes,
            totalBytes: result.totalBytes,
            totalBytesEstimate: null,
            speedBps: null,
            etaSeconds: 0,
            percent: 100,
          };
          this.updates.emitProgress(id);
        },
        appendLog: (line) => this.updates.appendLog(id, `[fetchlane] ${line}`),
        waitForRetry: (delay) => this.waitForRetryDelay(runningJob, delay),
      });
      checkpoint = outcome.checkpoint;
      // Matches the HLS path: a failed job keeps its partial file so a retry
      // resumes, and history removal is what reclaims it.
      if (outcome.state === "completed" || outcome.state === "cancelled") {
        await this.clearDirectCheckpoint(id, checkpoint);
      }
      this.updates.setState(
        id,
        outcome.state,
        outcome.state === "failed" ? outcome.errorMessage : null,
      );
    } finally {
      this.running.delete(id);
    }
  }

  private async runHlsJob(
    id: string,
    { runningJob, network, retryLimit }: HlsJobRunPreparation,
  ): Promise<void> {
    const job = this.jobs.get(id);
    if (!job) {
      this.running.delete(id);
      return;
    }
    let checkpoint =
      this.hlsCheckpoints.get(id) ?? this.db?.loadHlsDownload(id) ?? null;
    const outcome = await runHlsAttempts({
      jobId: id,
      spec: job.spec,
      network,
      retryLimit,
      runningJob,
      checkpoint,
      requestSession: this.hlsRequestSession,
      onProcess: (process) => {
        runningJob.proc = process;
        if (!process && runningJob.forceKillTimer) {
          clearTimeout(runningJob.forceKillTimer);
          runningJob.forceKillTimer = null;
        }
      },
      onCheckpoint: (nextCheckpoint) => {
        checkpoint = nextCheckpoint;
        this.hlsCheckpoints.set(id, nextCheckpoint);
        this.db?.saveHlsDownload(id, nextCheckpoint);
        job.outputFile = nextCheckpoint.outputPath;
        this.db?.upsert(job);
      },
      onProgress: (progress) => {
        job.progress = { ...progress, totalBytesEstimate: null };
        this.updates.emitProgress(id);
      },
      onCompleted: (result) => {
        job.outputFile = result.outputPath;
        job.progress = {
          downloadedBytes: result.downloadedBytes,
          totalBytes: result.totalBytes,
          totalBytesEstimate: null,
          speedBps: null,
          etaSeconds: 0,
          percent: 100,
        };
        this.updates.emitProgress(id);
      },
      appendLog: (line) => this.updates.appendLog(id, `[fetchlane] ${line}`),
      waitForRetry: (delay) => this.waitForRetryDelay(runningJob, delay),
    });
    checkpoint = outcome.checkpoint;

    if (outcome.fallbackReason) {
      await this.clearHlsCheckpoint(id, checkpoint);
      job.outputFile = null;
      this.db?.upsert(job);
      if (runningJob.cancelRequested || runningJob.pauseRequested) {
        this.running.delete(id);
        this.updates.setState(
          id,
          runningJob.pauseRequested ? "paused" : "cancelled",
          null,
        );
        return;
      }
      let binPath: string;
      try {
        binPath = (await this.ytdlp.ensure()).path;
      } catch (error) {
        this.running.delete(id);
        this.updates.setState(id, "failed", `yt-dlp not available: ${error}`);
        return;
      }
      if (runningJob.cancelRequested || runningJob.pauseRequested) {
        this.running.delete(id);
        this.updates.setState(
          id,
          runningJob.pauseRequested ? "paused" : "cancelled",
          null,
        );
        return;
      }
      this.updates.appendLog(
        id,
        `[fetchlane] ${outcome.fallbackReason} Fetchlane is using yt-dlp instead.`,
      );
      job.spec = {
        ...job.spec,
        downloadEngine: "ytdlp",
        requestContext: undefined,
      };
      this.db?.upsert(job);
      this.updates.emitState(id, job.state, job.error);
      const ytdlpOutcome = await this.runWithRetries(id, {
        engine: "ytdlp",
        binPath,
        runningJob,
        network,
        retryLimit,
      });
      this.finalizeJobRun(id, ytdlpOutcome);
      return;
    }

    this.running.delete(id);
    // A failed job keeps its checkpoint so the finished segments survive a retry;
    // history removal is what reclaims the work directory.
    if (outcome.state === "completed" || outcome.state === "cancelled")
      await this.clearHlsCheckpoint(id, checkpoint);
    this.updates.setState(
      id,
      outcome.state,
      outcome.state === "failed" ? outcome.errorMessage : null,
    );
  }

  private async runWithRetries(
    id: string,
    { binPath, runningJob, network, retryLimit }: YtdlpJobRunPreparation,
  ): Promise<JobRunOutcome> {
    let state: JobState = "failed";
    let error: string | null = "yt-dlp exited with non-zero status";
    let lastFailureLine: string | null = null;
    let recentFailureLines: string[] = [];
    let lastExitCode: number | null = 1;
    try {
      for (let attempt = 0; ; attempt++) {
        runningJob.attempt = attempt + 1;
        const { exitCode, lastStderrLine, recentStderrLines } =
          await this.runAttempt(id, binPath, runningJob, network);
        if (runningJob.cancelRequested) {
          state = "cancelled";
          error = null;
          break;
        }
        if (runningJob.pauseRequested) {
          state = "paused";
          error = null;
          break;
        }
        if (exitCode === 0) {
          state = "completed";
          error = null;
          break;
        }
        lastFailureLine = lastStderrLine;
        recentFailureLines = recentStderrLines;
        lastExitCode = exitCode;
        const job = this.jobs.get(id);
        const retryReason =
          attempt < retryLimit
            ? retryableFailureReason(
                exitCode,
                lastStderrLine,
                job?.logTail ?? [],
              )
            : null;
        if (!retryReason) {
          state = "failed";
          break;
        }
        const delay = retryDelayMs(attempt + 1);
        this.updates.appendLog(
          id,
          `[fetchlane] ${retryReason}; retrying in ${Math.round(delay / 1000)}s (attempt ${attempt + 2}/${retryLimit + 1})`,
        );
        if (!(await this.waitForRetryDelay(runningJob, delay))) {
          state = runningJob.pauseRequested ? "paused" : "cancelled";
          error = null;
          break;
        }
      }
    } finally {
      this.running.delete(id);
    }
    return { state, error, lastFailureLine, recentFailureLines, lastExitCode };
  }

  private finalizeJobRun(id: string, outcome: JobRunOutcome): void {
    const error =
      outcome.state === "failed"
        ? classifyDownloadFailure(
            outcome.lastFailureLine,
            outcome.recentFailureLines,
            outcome.lastExitCode,
          )
        : outcome.error;
    this.updates.setState(id, outcome.state, error);
  }

  private async buildArgs(
    spec: JobSpec,
    network: NetworkOptions = this.networkForSpec(spec),
  ): Promise<string[]> {
    const effectiveNetwork = {
      ...network,
      proxy: this.ytdlp.proxyUrl(network.proxy),
    };
    return buildDownloadArgs(
      spec,
      effectiveNetwork,
      await this.ytdlp.cookiesArgsForUrl(spec.url),
    );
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
    rj.tracker = newStreamTracker();
    const result = await runYtdlpAttempt({
      binPath,
      args: await this.buildArgs(job.spec, network),
      onSpawn: (proc) => {
        rj.proc = proc;
      },
      onLine: (line) => this.handleLine(id, line),
    });
    rj.proc = null;
    if (rj.forceKillTimer) {
      clearTimeout(rj.forceKillTimer);
      rj.forceKillTimer = null;
    }
    return result;
  }

  private stopRunningJob(rj: RunningJob, signal: TerminationSignal): void {
    rj.abortController?.abort();
    const proc = rj.proc;
    if (!proc) return;
    terminateProcessTree(proc, signal);
    if (signal === "SIGKILL" || rj.forceKillTimer) return;
    rj.forceKillTimer = setTimeout(() => {
      rj.forceKillTimer = null;
      if (rj.proc) terminateProcessTree(rj.proc, "SIGKILL");
    }, FORCE_KILL_GRACE_MS);
  }

  private async discardDirectCheckpoint(id: string): Promise<void> {
    const checkpoint =
      this.directCheckpoints.get(id) ?? this.db?.loadDirectDownload(id) ?? null;

    await this.clearDirectCheckpoint(id, checkpoint);
  }

  private async clearDirectCheckpoint(
    id: string,
    checkpoint: DirectDownloadCheckpoint | null,
  ): Promise<void> {
    this.directCheckpoints.delete(id);
    this.db?.deleteDirectDownload(id);
    try {
      await discardDirectDownload(checkpoint);
    } catch (error) {
      this.updates.appendLog(
        id,
        `[fetchlane] Could not remove partial download: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // Removed jobs are already gone from this.jobs, so the engine is no longer
  // known here; discarding both is a no-op for whichever kind is absent.
  private async discardCheckpoints(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      await this.discardHlsCheckpoint(id);
      await this.discardDirectCheckpoint(id);
    }
  }

  private async discardHlsCheckpoint(id: string): Promise<void> {
    const checkpoint =
      this.hlsCheckpoints.get(id) ?? this.db?.loadHlsDownload(id) ?? null;
    await this.clearHlsCheckpoint(id, checkpoint);
  }

  private async clearHlsCheckpoint(
    id: string,
    checkpoint: HlsDownloadCheckpoint | null,
  ): Promise<void> {
    this.hlsCheckpoints.delete(id);
    this.db?.deleteHlsDownload(id);
    try {
      await discardHlsDownload(checkpoint);
    } catch (error) {
      this.updates.appendLog(
        id,
        `[fetchlane] Could not remove HLS working files: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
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
      this.updates.emitProgress(id);
    } else {
      const outPath = parseOutputPath(line);
      if (outPath) {
        job.outputFile = outPath;
        this.db?.upsert(job);
      }
      const rj = this.running.get(id);
      if (
        rj &&
        job.progress.stage !== "processing" &&
        POSTPROCESS_LINE_RE.test(line)
      ) {
        rj.tracker.stage = "processing";
        job.progress = {
          ...job.progress,
          stage: "processing",
          speedBps: null,
          etaSeconds: null,
        };
        this.updates.emitProgress(id);
      }
      this.updates.appendLog(id, line);
    }
    return line;
  }

  private networkForSpec(spec: JobSpec): NetworkOptions {
    return sanitizeNetworkOptions(spec.networkOptions, this.network);
  }

  private persistQueuePositions(): void {
    this.syncQueuePositions(true);
  }

  private syncQueuePositions(persist: boolean): void {
    const queueSet = new Set(this.queue);
    const changed: Job[] = [];

    this.queue.forEach((id, index) => {
      const job = this.jobs.get(id);
      if (job && job.queuePosition !== index) {
        job.queuePosition = index;
        changed.push(job);
      }
    });

    for (const job of this.jobs.values()) {
      if (job.queuePosition !== null && !queueSet.has(job.id)) {
        job.queuePosition = null;
        changed.push(job);
      }
    }

    if (!changed.length) return;
    if (persist) this.db?.upsertMany(changed);
    this.updates.emitPositions(
      changed.map(
        (job) => [job.id, job.queuePosition] as [string, number | null],
      ),
    );
  }
}
