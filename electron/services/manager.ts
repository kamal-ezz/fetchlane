import type { ExtractionPipeline } from "../extract/pipeline";
import { randomUUID } from "crypto";
import type { YtdlpBin } from "./ytdlp";
import type { HistoryPage, JobsDb } from "./db";
import { JobStore } from "./job-store";
import {
  DEFAULT_NETWORK_OPTIONS,
  emptyProgress,
  isTerminal,
  type Job,
  type JobSpec,
  type JobState,
  type NetworkOptions,
} from "../shared/job.types";
import { discardConversionWorkspace } from "./conversion-output";
import {
  DownloadAttempts,
  newRunningJob,
  stopRunningJob,
  type DownloadOutcome,
  type DownloadRun,
} from "./download-attempts";
import { JobQueue } from "./job-queue";
import {
  MERGE_FAILURE_MESSAGE,
  automaticRetryAttempts,
  classifyDownloadFailure,
} from "./download-failure";
import { ManagerEvents } from "./manager-events";
import type { JobLogFiles } from "./job-log";
import { networkFields } from "../core/validation/schemas";
import type { RunningJob } from "./manager-runtime.types";
import type { EmitEvent } from "../shared/ipc";

// Each option falls back to the base value when it is missing or invalid.
export function resolveNetworkOptions(
  overrides: Partial<NetworkOptions> | null | undefined,
  base: NetworkOptions,
): NetworkOptions {
  const next: Record<string, unknown> = { ...base };
  for (const [key, schema] of Object.entries(networkFields)) {
    const parsed = schema.safeParse(overrides?.[key as keyof NetworkOptions]);
    if (parsed.success) next[key] = parsed.data;
  }
  return next as unknown as NetworkOptions;
}

// A job restored after a crash or quit has no transfer running.
// Only a crash leaves a job running; like a quit, it carries on from its
// partial file ahead of the rest of the queue. A job that was being paused
// stays paused.
const RESTORED_AS: Partial<Record<JobState, "queued" | "paused">> = {
  running: "queued",
  pausing: "paused",
};

function markStopped(job: Job, state: "queued" | "paused"): void {
  job.state = state;
  job.progress.speedBps = null;
  job.progress.etaSeconds = null;
}

export class Manager {
  private readonly store: JobStore;
  private readonly queue: JobQueue;
  private readonly attempts: DownloadAttempts;
  private running = new Map<string, RunningJob>();
  private jobRuns = new Map<string, Promise<void>>();
  private maxConcurrent: number;
  private activeCount = 0;
  private ready = true;
  private readonly removals = new Map<string, Promise<void>>();
  private shuttingDown = false;
  private readonly refreshOnStart = new WeakSet<Job>();
  private ytdlp: YtdlpBin;
  private updates: ManagerEvents;
  private network: NetworkOptions = { ...DEFAULT_NETWORK_OPTIONS };
  private logFiles: JobLogFiles | null;

  constructor(
    ytdlp: YtdlpBin,
    maxConcurrent: number,
    emit: EmitEvent,
    db: JobsDb | null = null,
    logFiles: JobLogFiles | null = null,
    pipeline?: ExtractionPipeline,
  ) {
    this.ytdlp = ytdlp;
    this.maxConcurrent = maxConcurrent;
    this.logFiles = logFiles;
    this.store = new JobStore(db);
    this.updates = new ManagerEvents(this.store, emit, logFiles);
    this.queue = new JobQueue(this.store, this.updates);
    this.attempts = new DownloadAttempts(
      this.store,
      this.updates,
      ytdlp,
      pipeline,
    );
    this.restore();
  }

  // Loads the unfinished jobs saved by the last run.
  private restore(): void {
    const interrupted: Job[] = [];
    const waiting: Job[] = [];
    for (const job of this.store.loadActive()) {
      this.refreshOnStart.add(job);
      if (job.state === "queued") waiting.push(job);
      if (job.state === "running") interrupted.push(job);
      const restoredAs = RESTORED_AS[job.state];
      if (restoredAs) markStopped(job, restoredAs);
      // Invalid saved active specs are restored as failures and belong in
      // history.
      if (restoredAs || isTerminal(job.state)) this.store.save(job);
    }
    const savedPosition = (job: Job) =>
      job.queuePosition ?? Number.MAX_SAFE_INTEGER;
    interrupted.sort((a, b) => a.createdAt - b.createdAt);
    waiting.sort(
      (a, b) =>
        savedPosition(a) - savedPosition(b) || a.createdAt - b.createdAt,
    );
    this.queue.restore([...interrupted, ...waiting].map((job) => job.id));
  }

  setReady(ready: boolean): void {
    // A dependency check that finishes during a quit must not restart work.
    this.ready = ready && !this.shuttingDown;
    if (this.ready) this.tick();
  }

  setNetworkOptions(opts: Partial<NetworkOptions>): void {
    this.network = resolveNetworkOptions(opts, this.network);
  }

  get networkOptions(): NetworkOptions {
    return { ...this.network };
  }

  setMaxConcurrent(n: number): void {
    if (!Number.isFinite(n) || n < 1) return;
    this.maxConcurrent = Math.floor(n);
    this.tick();
  }

  listJobs(): Job[] {
    return this.store.list();
  }

  listActiveJobs(): Job[] {
    return this.listJobs().filter((job) => !isTerminal(job.state));
  }

  hasRunningDownloads(): boolean {
    return this.listJobs().some(
      (job) => job.state === "running" || job.state === "pausing",
    );
  }

  // Called wherever jobs become finished.
  private trimHistoryCache(): void {
    this.store.trimHistory((id) => this.jobRuns.has(id));
  }

  historyPage(query: string, offset: number, limit: number): HistoryPage {
    this.trimHistoryCache();
    return this.store.historyPage(query, offset, limit);
  }

  historyPageAsync(
    query: string,
    offset: number,
    limit: number,
  ): Promise<HistoryPage> {
    this.trimHistoryCache();
    return this.store.historyPageAsync(query, offset, limit);
  }

  completedDuplicateCounts(specs: JobSpec[]): number[] {
    return this.store.completedDuplicateCounts(specs);
  }

  queuedIds(): string[] {
    return this.queue.list();
  }

  reorderQueue(ids: string[]): string[] {
    return this.queue.reorder(ids);
  }

  enqueue(spec: JobSpec): string {
    return this.enqueueMany([spec])[0]!;
  }

  enqueueMany(specs: readonly JobSpec[], incognito = false): string[] {
    const createdAt = Date.now();
    const added = specs.map(
      (spec): Job => ({
        id: randomUUID(),
        spec,
        state: "queued",
        progress: emptyProgress(),
        error: null,
        logTail: [],
        outputFile: null,
        queuePosition: null,
        createdAt,
        finishedAt: null,
      }),
    );
    if (!added.length) return [];

    this.queue.append(added, () => this.store.add(added, incognito));
    this.updates.emitAdded(added);
    setImmediate(() => this.tick());
    return added.map((job) => job.id);
  }

  pause(id: string): void {
    const job = this.store.get(id);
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
      stopRunningJob(rj, "SIGTERM");
      this.updates.setState(id, "pausing", null);
      return;
    }
    if (job.state === "queued") {
      this.queue.remove(job);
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
    if (this.removals.has(id)) return;
    const job = this.store.lookup(id);
    if (job?.state !== "failed" && job?.state !== "cancelled") return;
    if (!job.spec.url || !job.spec.outputDir)
      throw new Error("Edit the download URL and folder before retrying.");
    const fresh =
      job.restart === "fresh" || job.error === MERGE_FAILURE_MESSAGE;
    const previous = job.state;
    this.requeue(job, fresh ? "fresh" : job.restart);
    this.log(
      id,
      fresh
        ? "retry requested; re-downloading from scratch because the previous merge failed"
        : `retry requested after ${previous} job; resuming from any partial files`,
    );
    this.tick();
  }

  resume(id: string): void {
    if (this.removals.has(id)) return;
    const job = this.store.get(id);
    if (job?.state !== "paused") return;
    this.requeue(job, job.restart);
    this.log(id, "resume requested");
    this.tick();
  }

  // Diagnostics from outside the job's own process, such as the safe proxy.
  recordDiagnostic(id: string, message: string): void {
    if (this.running.has(id)) this.log(id, message);
  }

  outputFile(id: string): string | null {
    return this.store.peek(id)?.outputFile ?? null;
  }

  logPath(id: string): string | null {
    return this.logFiles?.existingPath(id) ?? null;
  }

  private log(id: string, message: string): void {
    this.updates.note(id, message);
  }

  private requeue(job: Job, restart: Job["restart"]): void {
    const queued: Job = {
      ...job,
      restart,
      state: "queued",
      error: null,
      finishedAt: null,
      progress: { ...job.progress, speedBps: null, etaSeconds: null },
    };
    this.queue.append([queued], () => this.store.save(queued));
    // The renderer needs the old state to invalidate the history page.
    if (isTerminal(job.state)) this.updates.emitAdded([{ ...job }]);
    this.refreshOnStart.add(job);
    Object.assign(job, queued);
    this.updates.emitState(job.id, "queued", null);
  }

  cancel(id: string): void {
    const job = this.store.get(id);
    if (!job || isTerminal(job.state)) return;
    const rj = this.running.get(id);
    if (!rj) {
      this.queue.remove(job);
      this.updates.setState(id, "cancelled", null);
      this.trimHistoryCache();
      return;
    }
    if (!rj.cancelRequested) this.log(id, "cancel requested");
    rj.cancelRequested = true;
    rj.wakeRetryWait?.();
    stopRunningJob(rj, "SIGKILL");
  }

  async cancelUnfinishedAndWait(): Promise<void> {
    for (const job of this.listActiveJobs()) this.cancel(job.id);
    await Promise.allSettled([...this.jobRuns.values()]);
  }

  // Stops every download for an app quit without giving up on any of them:
  // queued jobs stay queued, and running ones go back to the front of the
  // queue in the order they started, so the next launch carries on. Jobs the
  // user was already pausing stay paused.
  async suspendForShutdown(): Promise<void> {
    this.shuttingDown = true;
    this.ready = false;
    const interrupted = [...this.running]
      .filter(([, rj]) => !rj.pauseRequested && !rj.cancelRequested)
      .map(([id]) => id);
    for (const id of interrupted) {
      this.log(id, "stopping for app quit; it will continue on next launch");
      this.pause(id);
    }
    await Promise.allSettled([
      ...this.jobRuns.values(),
      ...this.removals.values(),
    ]);
    for (const job of this.store.privateJobs()) {
      try {
        await discardConversionWorkspace(job.spec, job.id, job.restart);
      } catch (error) {
        console.error(
          "Could not remove an incognito conversion workspace:",
          error,
        );
      }
    }

    const resumable = interrupted.filter(
      (id) => this.store.get(id)?.state === "paused",
    );
    // Jobs that had left the queue to start but stopped before spawning.
    const waiting = new Set(this.queue.list());
    const preparing = this.listJobs()
      .filter((job) => job.state === "queued" && !waiting.has(job.id))
      .map((job) => job.id);
    this.queue.prepend([...resumable, ...preparing]);
    for (const id of resumable) this.updates.setState(id, "queued", null);
  }

  remove(id: string): Promise<void> {
    const pending = this.removals.get(id);
    if (pending) return pending;
    const job = this.store.lookup(id);
    if (!job) return Promise.resolve();
    const removal = this.discardJob(job).finally(() =>
      this.removals.delete(id),
    );
    this.removals.set(id, removal);
    return removal;
  }

  private async discardJob(job: Job): Promise<void> {
    const { id, spec } = job;
    this.cancel(id);
    await this.jobRuns.get(id);
    await discardConversionWorkspace(spec, id, job.restart);
    this.updates.flushProgress(id);
    this.store.delete(id);
    this.logFiles?.remove(id);
  }

  clearTerminalHistory(): Promise<number> {
    return this.deleteTerminalHistory();
  }

  pruneTerminalHistory(cutoffMs: number): Promise<number> {
    if (!Number.isFinite(cutoffMs)) {
      throw new Error("cutoffMs must be a finite number");
    }
    return this.deleteTerminalHistory(cutoffMs);
  }

  private async deleteTerminalHistory(cutoffMs?: number): Promise<number> {
    const terminal = this.store.finishedJobs(cutoffMs);
    const results = await Promise.allSettled(
      terminal.map(({ id }) => this.remove(id)),
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
    return terminal.length;
  }

  private tick(): void {
    if (!this.ready) return;
    const started: Array<[string, null]> = [];
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const id = this.queue.take();
      if (id === undefined) break;
      started.push([id, null]);
      this.activeCount++;
      const run = this.runJob(id).finally(() => {
        this.activeCount--;
        this.jobRuns.delete(id);
        this.queue.finished(id);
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
      this.finalizeJobRun(id, await this.attempts.run(id, preparation));
    } finally {
      this.running.delete(id);
    }
  }

  private async prepareJobRun(id: string): Promise<DownloadRun | null> {
    const job = this.store.get(id);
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
      if (job.state !== "queued" || job.queuePosition !== null) return null;
      this.updates.setState(id, "failed", `yt-dlp not available: ${error}`);
      return null;
    }
    if (job.state !== "queued" || job.queuePosition !== null) return null;
    // A tool update or a quit can begin while yt-dlp is being located: the
    // job has not started, so it goes back to the front of the queue, to
    // run once the tools are ready again or on the next launch.
    if (!this.ready) {
      this.queue.putBack(id);
      return null;
    }
    const runningJob = newRunningJob();
    runningJob.refresh = this.refreshOnStart.delete(job);
    this.running.set(id, runningJob);
    this.updates.setState(id, "running", null);
    const retryLimit = automaticRetryAttempts(network.retries);
    this.log(
      id,
      `run started: ${job.spec.url} (yt-dlp ${binPath}, up to ${retryLimit + 1} attempts)`,
    );
    return { runningJob, network, retryLimit, binPath };
  }

  private finalizeJobRun(id: string, outcome: DownloadOutcome): void {
    if (outcome.state !== "failed") {
      this.log(id, `run ended: ${outcome.state}`);
      this.updates.setState(id, outcome.state, outcome.error);
      return;
    }
    const error =
      outcome.error ??
      classifyDownloadFailure(
        outcome.lastFailureLine,
        outcome.recentFailureLines,
        outcome.lastExitCode,
      );
    const failed = this.store.get(id);
    if (failed && error === MERGE_FAILURE_MESSAGE) failed.restart = "fresh";
    this.log(id, `run failed: ${error}`);
    this.log(id, `last yt-dlp error: ${outcome.lastFailureLine ?? "(none)"}`);
    this.updates.setState(id, "failed", error);
  }

  private networkForSpec(spec: JobSpec): NetworkOptions {
    return resolveNetworkOptions(spec.networkOptions, this.network);
  }
}
