import type { ChildProcess } from "child_process";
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
  type StreamProgressTracker,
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
import { isRetryableDirectDownloadError } from "./direct-download-error";
import { discardDirectDownload } from "./direct-download-file";
import type { DirectDownloadCheckpoint } from "./direct-download.types";
import { supportsNativeDirectNetwork } from "./direct-download-network";
import { isHlsFallbackError } from "./hls-download-error";
import { discardHlsDownload } from "./hls-download-file";
import type { HlsDownloadCheckpoint } from "./hls-download.types";

const LOG_TAIL_MAX = 200;
const PROGRESS_EMIT_INTERVAL_MS = 150;
const FORCE_KILL_GRACE_MS = 5_000;
const POSTPROCESS_LINE_RE =
  /^\[(?:Merger|ExtractAudio|VideoConvertor|VideoRemuxer|Fixup[^\]]*|EmbedThumbnail|EmbedSubtitle|Metadata|SponsorBlock|ModifyChapters|SplitChapters)\]/;

type Emit = (channel: string, data: unknown) => void;

interface RunningJob {
  proc: ChildProcess | null;
  abortController: AbortController | null;
  pauseRequested: boolean;
  cancelRequested: boolean;
  retryTimer: NodeJS.Timeout | null;
  wakeRetryWait: (() => void) | null;
  forceKillTimer: NodeJS.Timeout | null;
  attempt: number;
  tracker: StreamProgressTracker;
}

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
    proxy:
      typeof overrides?.proxy === "string"
        ? overrides.proxy.trim()
        : base.proxy,
  };
}

export class Manager {
  private jobs = new Map<string, Job>();
  private running = new Map<string, RunningJob>();
  private jobRuns = new Map<string, Promise<void>>();
  private progressEmits = new Map<
    string,
    { lastEmitMs: number; timer: NodeJS.Timeout | null }
  >();
  private directCheckpoints = new Map<string, DirectDownloadCheckpoint>();
  private hlsCheckpoints = new Map<string, HlsDownloadCheckpoint>();
  private queue: string[] = [];
  private maxConcurrent: number;
  private activeCount = 0;
  private ytdlp: YtdlpBin;
  private emit: Emit;
  private db: JobsDb | null;
  private network: NetworkOptions = { ...DEFAULT_NETWORK_OPTIONS };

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
      this.stopRunningJob(rj, "SIGTERM");
      this.setJobState(id, "pausing", null);
      return;
    }
    if (job.state === "queued") {
      const idx = this.queue.indexOf(id);
      if (idx >= 0) this.queue.splice(idx, 1);
      this.db?.setQueueOrder([...this.queue]);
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
    if (job?.state !== "paused") return;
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
        this.setJobState(id, "cancelled", null);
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
    this.setJobState(id, "cancelled", null);
  }

  async cancelUnfinishedAndWait(): Promise<void> {
    for (const job of this.unfinishedJobs()) this.cancel(job.id);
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
    this.db?.deleteTerminalJobs();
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
    this.db?.deleteTerminalJobsBefore(cutoffMs);
    for (const id of terminalIds) this.jobs.delete(id);
    return terminalIds.length;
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
        this.setJobState(id, "failed", `yt-dlp not available: ${error}`);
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
    this.setJobState(id, "running", null);
    const shared = {
      runningJob,
      network,
      retryLimit: automaticRetryAttempts(network.retries),
    };
    if (useNative) return { ...shared, engine: nativeEngine };
    if (nativeEngine) {
      this.appendLog(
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
    const { runDirectDownload } = await import("./direct-download.js");
    let state: JobState = "failed";
    let errorMessage: string | null = null;
    try {
      for (let attempt = 0; ; attempt++) {
        runningJob.attempt = attempt + 1;
        const abortController = new AbortController();
        runningJob.abortController = abortController;
        try {
          const result = await runDirectDownload({
            jobId: id,
            url: job.spec.url,
            outputDir: job.spec.outputDir,
            title: job.spec.title,
            outputTemplate: job.spec.outputTemplate,
            connections: network.concurrentFragments,
            rateLimit: network.rateLimit,
            proxy: network.proxy,
            requestContext: job.spec.requestContext,
            checkpoint,
            signal: abortController.signal,
            onCheckpoint: (nextCheckpoint) => {
              checkpoint = nextCheckpoint;
              this.directCheckpoints.set(id, nextCheckpoint);
              this.db?.saveDirectDownload(id, nextCheckpoint);
              job.outputFile = nextCheckpoint.outputPath;
              this.db?.upsert(job);
            },
            onProgress: (progress) => {
              job.progress = {
                ...progress,
                totalBytesEstimate: null,
              };
              this.emitProgress(id);
            },
          });
          job.outputFile = result.outputPath;
          job.progress = {
            downloadedBytes: result.downloadedBytes,
            totalBytes: result.totalBytes,
            totalBytesEstimate: null,
            speedBps: null,
            etaSeconds: 0,
            percent: 100,
          };
          this.emitProgress(id);
          state = "completed";
          break;
        } catch (error) {
          if (runningJob.cancelRequested) {
            state = "cancelled";
            break;
          }
          if (runningJob.pauseRequested) {
            state = "paused";
            break;
          }
          errorMessage =
            error instanceof Error
              ? error.message
              : "The direct download stopped unexpectedly.";
          if (attempt >= retryLimit || !isRetryableDirectDownloadError(error)) {
            state = "failed";
            break;
          }
          const delay = retryDelayMs(attempt + 1);
          this.appendLog(
            id,
            `[fetchlane] Temporary network issue; retrying in ${Math.round(delay / 1000)}s (attempt ${attempt + 2}/${retryLimit + 1})`,
          );
          if (!(await this.waitForRetryDelay(runningJob, delay))) {
            state = runningJob.pauseRequested ? "paused" : "cancelled";
            break;
          }
        } finally {
          runningJob.abortController = null;
        }
      }
    } finally {
      this.running.delete(id);
    }

    if (state !== "paused") {
      try {
        await discardDirectDownload(checkpoint);
      } catch (error) {
        this.appendLog(
          id,
          `[fetchlane] Could not remove partial download: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      this.directCheckpoints.delete(id);
      this.db?.deleteDirectDownload(id);
    }
    this.setJobState(id, state, state === "failed" ? errorMessage : null);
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
    const { runHlsDownload } = await import("./hls-download.js");
    let state: JobState = "failed";
    let errorMessage: string | null = null;
    let fallbackReason: string | null = null;

    for (let attempt = 0; ; attempt++) {
      runningJob.attempt = attempt + 1;
      const abortController = new AbortController();
      runningJob.abortController = abortController;
      try {
        const result = await runHlsDownload({
          jobId: id,
          url: job.spec.url,
          outputDir: job.spec.outputDir,
          title: job.spec.title,
          outputTemplate: job.spec.outputTemplate,
          connections: network.concurrentFragments,
          rateLimit: network.rateLimit,
          proxy: network.proxy,
          requestContext: job.spec.requestContext,
          checkpoint,
          signal: abortController.signal,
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
            job.progress = {
              ...progress,
              totalBytesEstimate: null,
            };
            this.emitProgress(id);
          },
        });
        job.outputFile = result.outputPath;
        job.progress = {
          downloadedBytes: result.downloadedBytes,
          totalBytes: result.totalBytes,
          totalBytesEstimate: null,
          speedBps: null,
          etaSeconds: 0,
          percent: 100,
        };
        this.emitProgress(id);
        state = "completed";
        break;
      } catch (error) {
        if (runningJob.cancelRequested) {
          state = "cancelled";
          break;
        }
        if (runningJob.pauseRequested) {
          state = "paused";
          break;
        }
        if (isHlsFallbackError(error)) {
          fallbackReason = error.message;
          break;
        }
        errorMessage =
          error instanceof Error
            ? error.message
            : "The HLS download stopped unexpectedly.";
        if (attempt >= retryLimit || !isRetryableDirectDownloadError(error)) {
          state = "failed";
          break;
        }
        const delay = retryDelayMs(attempt + 1);
        this.appendLog(
          id,
          `[fetchlane] Temporary HLS network issue; retrying in ${Math.round(delay / 1000)}s (attempt ${attempt + 2}/${retryLimit + 1})`,
        );
        if (!(await this.waitForRetryDelay(runningJob, delay))) {
          state = runningJob.pauseRequested ? "paused" : "cancelled";
          break;
        }
      } finally {
        runningJob.abortController = null;
        runningJob.proc = null;
      }
    }

    if (fallbackReason) {
      await this.clearHlsCheckpoint(id, checkpoint);
      job.outputFile = null;
      this.db?.upsert(job);
      if (runningJob.cancelRequested || runningJob.pauseRequested) {
        this.running.delete(id);
        this.setJobState(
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
        this.setJobState(id, "failed", `yt-dlp not available: ${error}`);
        return;
      }
      if (runningJob.cancelRequested || runningJob.pauseRequested) {
        this.running.delete(id);
        this.setJobState(
          id,
          runningJob.pauseRequested ? "paused" : "cancelled",
          null,
        );
        return;
      }
      this.appendLog(
        id,
        `[fetchlane] ${fallbackReason} Fetchlane is using yt-dlp instead.`,
      );
      job.spec = {
        ...job.spec,
        downloadEngine: "ytdlp",
        requestContext: undefined,
      };
      this.db?.upsert(job);
      this.emitState(id, job.state, job.error);
      const outcome = await this.runWithRetries(id, {
        engine: "ytdlp",
        binPath,
        runningJob,
        network,
        retryLimit,
      });
      this.finalizeJobRun(id, outcome);
      return;
    }

    this.running.delete(id);
    if (state !== "paused") await this.clearHlsCheckpoint(id, checkpoint);
    this.setJobState(id, state, state === "failed" ? errorMessage : null);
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
        this.appendLog(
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
    this.setJobState(id, outcome.state, error);
  }

  private buildArgs(
    spec: JobSpec,
    network: NetworkOptions = this.networkForSpec(spec),
  ): string[] {
    return buildDownloadArgs(spec, network, this.ytdlp.cookiesArgs());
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
      args: this.buildArgs(job.spec, network),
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
    this.directCheckpoints.delete(id);
    this.db?.deleteDirectDownload(id);
    try {
      await discardDirectDownload(checkpoint);
    } catch (error) {
      this.appendLog(
        id,
        `[fetchlane] Could not remove partial download: ${error instanceof Error ? error.message : String(error)}`,
      );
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
      this.appendLog(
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
      this.emitProgress(id);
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
        this.emitProgress(id);
      }
      this.appendLog(id, line);
    }
    return line;
  }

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
    this.emit("job://positions", {
      positions: changed.map(
        (job) => [job.id, job.queuePosition] as [string, number | null],
      ),
    });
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
      downloadEngine: job?.spec.downloadEngine,
      requestContext: job?.spec.requestContext ?? null,
    });
  }
}
