import { randomUUID } from "crypto";
import type { YtdlpBin } from "./ytdlp";
import { duplicateDownloadKey } from "../core/duplicate-download";
import type { HistoryPage } from "./db";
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
  MERGE_FAILURE_MESSAGE,
  automaticRetryAttempts,
  classifyDownloadFailure,
  retryDelayMs,
  retryableFailureReason,
} from "./download-failure";
import { ManagerEvents } from "./manager-events";
import type { JobLogFiles } from "./job-log";
import { parseProxyUrl } from "../core/proxy-url";
import type { RunningJob } from "./manager-runtime.types";

const FORCE_KILL_GRACE_MS = 5_000;
const POSTPROCESS_LINE_RE =
  /^\[(?:Merger|ExtractAudio|VideoConvertor|VideoRemuxer|Fixup[^\]]*|EmbedThumbnail|EmbedSubtitle|Metadata|SponsorBlock|ModifyChapters|SplitChapters)\]/;

type Emit = (channel: string, data: unknown) => void;

interface JobRunPreparation {
  runningJob: RunningJob;
  network: NetworkOptions;
  retryLimit: number;
  binPath: string;
}

interface BuildArgsOptions {
  jobId?: string;
  forceOverwrites?: boolean;
}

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
    parseProxyUrl(proxy);
    return proxy;
  } catch {
    return fallback;
  }
}

const OWN_LOG_PREFIX = "[fetchlane] ";

// Fetchlane's own notes quote yt-dlp arguments, which must not be mistaken
// for yt-dlp output when deciding whether a failure is worth retrying.
function ytdlpLines(lines: readonly string[]): string[] {
  return lines.filter((line) => !line.startsWith(OWN_LOG_PREFIX));
}

function redactProxyCredentials(args: readonly string[]): string[] {
  return args.map((arg, index) => {
    if (args[index - 1] !== "--proxy") return arg;
    try {
      const url = new URL(arg);
      if (url.username) url.username = "***";
      if (url.password) url.password = "***";
      return url.toString();
    } catch {
      return "***";
    }
  });
}

export class Manager {
  private jobs = new Map<string, Job>();
  private running = new Map<string, RunningJob>();
  private jobRuns = new Map<string, Promise<void>>();
  private queue: string[] = [];
  private maxConcurrent: number;
  private activeCount = 0;
  private ready = true;

  setReady(ready: boolean): void {
    this.ready = ready;
    if (ready) this.tick();
  }
  private ytdlp: YtdlpBin;
  private db: JobsDb | null;
  private updates: ManagerEvents;
  private network: NetworkOptions = { ...DEFAULT_NETWORK_OPTIONS };
  private freshRestarts = new Set<string>();
  private logFiles: JobLogFiles | null;

  constructor(
    ytdlp: YtdlpBin,
    maxConcurrent: number,
    emit: Emit,
    db: JobsDb | null = null,
    logFiles: JobLogFiles | null = null,
  ) {
    this.ytdlp = ytdlp;
    this.maxConcurrent = maxConcurrent;
    this.db = db;
    this.logFiles = logFiles;
    this.updates = new ManagerEvents(this.jobs, emit, db, logFiles);
    if (db) {
      const restoredQueue: Job[] = [];
      for (const j of db.loadAll(false)) {
        // Invalid saved active specs are restored as failures and belong in history.
        if (isTerminal(j.state)) db.upsert(j);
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

  listActiveJobs(): Job[] {
    this.trimHistoryCache();
    return this.listJobs().filter((job) => !isTerminal(job.state));
  }

  private trimHistoryCache(): void {
    if (!this.db) return;
    const terminal = this.listJobs().filter(
      (job) => isTerminal(job.state) && !this.jobRuns.has(job.id),
    );
    for (const job of terminal.slice(0, Math.max(0, terminal.length - 100)))
      this.jobs.delete(job.id);
  }

  private lookupJob(id: string): Job | undefined {
    const job = this.jobs.get(id) ?? this.db?.get(id);
    if (job) this.jobs.set(id, job);
    return job;
  }

  historyPage(query: string, offset: number, limit: number): HistoryPage {
    this.trimHistoryCache();
    if (this.db) return this.db.historyPage(query, offset, limit);
    const history = this.listJobs().filter((job) => isTerminal(job.state));
    const search = query.trim().toLocaleLowerCase();
    const matching = history
      .filter((job) =>
        [
          job.spec.title,
          job.spec.url,
          job.spec.presetId,
          job.spec.collection?.title,
          job.error,
          job.outputFile,
          job.state,
        ].some((value) => value?.toLocaleLowerCase().includes(search)),
      )
      .sort(
        (a, b) =>
          (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt) ||
          b.id.localeCompare(a.id),
      );
    return {
      jobs: matching.slice(offset, offset + limit),
      total: history.length,
      matched: matching.length,
    };
  }

  completedDuplicateCounts(specs: JobSpec[]): number[] {
    return specs.map((spec) =>
      this.db
        ? this.db.completedDuplicateCount(spec)
        : this.listJobs().filter(
            (job) =>
              job.state === "completed" &&
              duplicateDownloadKey(job.spec) === duplicateDownloadKey(spec),
          ).length,
    );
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
    return this.enqueueMany([spec])[0]!;
  }

  enqueueMany(specs: readonly JobSpec[]): string[] {
    const queueStart = this.nextQueuePosition();
    const createdAt = Date.now();
    const added = specs.map(
      (spec, index): Job => ({
        id: randomUUID(),
        spec,
        state: "queued",
        progress: emptyProgress(),
        error: null,
        logTail: [],
        outputFile: null,
        queuePosition: queueStart + index,
        createdAt,
        finishedAt: null,
      }),
    );
    if (!added.length) return [];

    for (const job of added) {
      this.jobs.set(job.id, job);
      this.queue.push(job.id);
    }
    this.db?.upsertMany(added);
    this.updates.emitAdded(added);
    setImmediate(() => this.tick());
    return added.map((job) => job.id);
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
      this.leaveQueue(job);
      this.updates.setState(id, "paused", null);
    }
  }

  pauseAll(): void {
    const ids = this.listJobs()
      .filter((j) => j.state === "running" || j.state === "queued")
      .map((j) => j.id);
    for (const id of ids) this.pause(id);
  }

  // Retrying in place keeps the job ID and output path, which is what lets
  // yt-dlp continue from the partial file it already wrote. After a failed
  // merge those files are the problem, so that retry starts from scratch.
  retry(id: string): void {
    const job = this.lookupJob(id);
    if (job?.state !== "failed" && job?.state !== "cancelled") return;
    const fresh = job.error === MERGE_FAILURE_MESSAGE;
    if (fresh) this.freshRestarts.add(id);
    this.log(
      id,
      fresh
        ? "retry requested; re-downloading from scratch because the previous merge failed"
        : `retry requested after ${job.state} job; resuming from any partial files`,
    );
    this.updates.emitAdded([job]);
    this.requeue(id, job);
  }

  resume(id: string): void {
    const job = this.jobs.get(id);
    if (job?.state !== "paused") return;
    this.log(id, "resume requested");
    this.requeue(id, job);
  }

  // Diagnostics from outside the job's own process, such as the safe proxy.
  recordDiagnostic(id: string, message: string): void {
    if (this.running.has(id)) this.log(id, message);
  }

  logPath(id: string): string | null {
    return this.logFiles?.existingPath(id) ?? null;
  }

  private log(id: string, message: string): void {
    this.updates.appendLog(id, `${OWN_LOG_PREFIX}${message}`);
  }

  private requeue(id: string, job: Job): void {
    job.finishedAt = null;
    job.error = null;
    job.progress.speedBps = null;
    job.progress.etaSeconds = null;
    if (!this.queue.includes(id)) {
      job.queuePosition = this.nextQueuePosition();
      this.queue.push(id);
    }
    this.updates.setState(id, "queued", null);
    this.tick();
  }

  cancel(id: string): void {
    const job = this.jobs.get(id);
    if (!job || isTerminal(job.state)) return;
    const rj = this.running.get(id);
    if (rj) {
      if (!rj.cancelRequested) this.log(id, "cancel requested");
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
        this.stopRunningJob(rj, "SIGKILL");
      } else {
        this.updates.setState(id, "cancelled", null);
      }
      return;
    }
    this.leaveQueue(job);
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
    this.freshRestarts.delete(id);
    this.db?.delete(id);
    this.logFiles?.remove(id);
  }

  clearTerminalHistory(): number {
    const terminalIds = this.db
      ? this.db.terminalIds()
      : [...this.jobs.values()]
          .filter((job) => isTerminal(job.state))
          .map((job) => job.id);
    this.db?.deleteTerminalJobs();
    for (const id of terminalIds) this.forget(id);
    return terminalIds.length;
  }

  pruneTerminalHistory(cutoffMs: number): number {
    if (!Number.isFinite(cutoffMs)) {
      throw new Error("cutoffMs must be a finite number");
    }
    const terminalIds = this.db
      ? this.db.terminalIds(cutoffMs)
      : [...this.jobs.values()]
          .filter(
            (job) =>
              isTerminal(job.state) &&
              job.finishedAt !== null &&
              job.finishedAt < cutoffMs,
          )
          .map((job) => job.id);
    this.db?.deleteTerminalJobsBefore(cutoffMs);
    for (const id of terminalIds) this.forget(id);
    return terminalIds.length;
  }

  private forget(id: string): void {
    this.jobs.delete(id);
    this.freshRestarts.delete(id);
    this.logFiles?.remove(id);
  }

  private tick(): void {
    if (!this.ready) return;
    const started: Array<[string, null]> = [];
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const id = this.queue.shift()!;
      const job = this.jobs.get(id);
      if (job) job.queuePosition = null;
      started.push([id, null]);
      this.activeCount++;
      const run = this.runJob(id).finally(() => {
        this.activeCount--;
        this.jobRuns.delete(id);
        this.updates.flushProgress(id);
        this.trimHistoryCache();
        this.tick();
      });
      this.jobRuns.set(id, run);
    }
    // The jobs left behind keep their positions: only their relative order
    // matters, so renumbering them all on every start would rewrite the whole
    // queue for each download in a playlist. The started job's cleared
    // position is saved with its next state change.
    if (started.length) this.updates.emitPositions(started);
  }

  private async runJob(id: string): Promise<void> {
    const preparation = await this.prepareJobRun(id);
    if (!preparation) return;
    try {
      this.finalizeJobRun(id, await this.runWithRetries(id, preparation));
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
    let binPath: string;
    try {
      binPath = (await this.ytdlp.ensure()).path;
    } catch (error) {
      this.updates.setState(id, "failed", `yt-dlp not available: ${error}`);
      return null;
    }
    if (job.state !== "queued") return null;
    const runningJob: RunningJob = {
      proc: null,
      pauseRequested: false,
      cancelRequested: false,
      retryTimer: null,
      wakeRetryWait: null,
      forceKillTimer: null,
      attempt: 0,
      forceOverwrites: this.freshRestarts.delete(id),
      tracker: newStreamTracker(),
    };
    this.running.set(id, runningJob);
    this.updates.setState(id, "running", null);
    const retryLimit = automaticRetryAttempts(network.retries);
    this.log(
      id,
      `run started: ${job.spec.url} (yt-dlp ${binPath}, up to ${retryLimit + 1} attempts)`,
    );
    return { runningJob, network, retryLimit, binPath };
  }

  private async runWithRetries(
    id: string,
    { binPath, runningJob, network, retryLimit }: JobRunPreparation,
  ): Promise<JobRunOutcome> {
    let state: JobState = "failed";
    let error: string | null = "yt-dlp exited with non-zero status";
    let lastFailureLine: string | null = null;
    let recentFailureLines: string[] = [];
    let lastExitCode: number | null = 1;
    try {
      for (let attempt = 0; ; attempt++) {
        runningJob.attempt = attempt + 1;
        this.log(id, `attempt ${attempt + 1}/${retryLimit + 1} started`);
        const { exitCode, lastStderrLine, recentStderrLines } =
          await this.runAttempt(id, binPath, runningJob, network);
        runningJob.forceOverwrites = false;
        this.log(
          id,
          exitCode === null
            ? `attempt ${attempt + 1} ended without an exit code (killed or crashed)`
            : `attempt ${attempt + 1} exited with code ${exitCode}`,
        );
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
                ytdlpLines(job?.logTail ?? []),
              )
            : null;
        if (!retryReason) {
          this.log(
            id,
            attempt < retryLimit
              ? "not retrying automatically: the failure does not look temporary"
              : "not retrying automatically: attempts exhausted",
          );
          state = "failed";
          break;
        }
        const delay = retryDelayMs(attempt + 1);
        this.log(
          id,
          `${retryReason}; retrying in ${Math.round(delay / 1000)}s (attempt ${attempt + 2}/${retryLimit + 1})`,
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
    if (outcome.state === "failed") {
      this.log(id, `run failed: ${error}`);
      this.log(id, `last yt-dlp error: ${outcome.lastFailureLine ?? "(none)"}`);
    } else {
      this.log(id, `run ended: ${outcome.state}`);
    }
    this.updates.setState(id, outcome.state, error);
  }

  private async buildArgs(
    spec: JobSpec,
    network: NetworkOptions = this.networkForSpec(spec),
    { jobId, forceOverwrites = false }: BuildArgsOptions = {},
  ): Promise<string[]> {
    const effectiveNetwork = {
      ...network,
      proxy: this.ytdlp.proxyUrl(network.proxy, jobId),
    };
    return buildDownloadArgs(spec, effectiveNetwork, {
      forceOverwrites,
      runtimeArgs: this.ytdlp.runtimeArgs(),
    });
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
    const args = await this.buildArgs(job.spec, network, {
      jobId: id,
      forceOverwrites: rj.forceOverwrites,
    });
    this.log(id, `command: yt-dlp ${redactProxyCredentials(args).join(" ")}`);
    const result = await runYtdlpAttempt({
      binPath,
      args,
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
    const proc = rj.proc;
    if (!proc) return;
    terminateProcessTree(proc, signal);
    if (signal === "SIGKILL" || rj.forceKillTimer) return;
    rj.forceKillTimer = setTimeout(() => {
      rj.forceKillTimer = null;
      if (rj.proc) terminateProcessTree(rj.proc, "SIGKILL");
    }, FORCE_KILL_GRACE_MS);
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

  // Positions only need to increase along the queue, so a job joining it goes
  // after the last one instead of at queue.length.
  private nextQueuePosition(): number {
    const lastId = this.queue[this.queue.length - 1];
    const last = lastId === undefined ? null : this.jobs.get(lastId);
    return last?.queuePosition == null ? 0 : last.queuePosition + 1;
  }

  // The caller's state change persists and reports the cleared position.
  private leaveQueue(job: Job): void {
    const index = this.queue.indexOf(job.id);
    if (index >= 0) this.queue.splice(index, 1);
    job.queuePosition = null;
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
