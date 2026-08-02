import { spawn, ChildProcess } from "child_process";
import { randomUUID } from "crypto";
import type { YtdlpBin } from "./ytdlp";
import { JobsDb } from "./db";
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
  PROGRESS_TEMPLATE,
  accumulateProgress,
  emptyProgress,
  newStreamTracker,
  parseOutputPath,
  parseProgressLine,
  type StreamProgressTracker,
} from "./download-progress";
import {
  automaticRetryAttempts,
  classifyDownloadFailure,
  retryDelayMs,
  retryableFailureReason,
} from "./download-failure";

export * from "./manager.types";
export {
  PROGRESS_TEMPLATE,
  accumulateProgress,
  newStreamTracker,
  parseOutputPath,
  parseProgressLine,
} from "./download-progress";
export {
  automaticRetryAttempts,
  classifyDownloadFailure,
  retryDelayMs,
  retryableFailureReason,
} from "./download-failure";

const LOG_TAIL_MAX = 200;
const RECENT_STDERR_MAX_LINES = 20;
const PROGRESS_EMIT_INTERVAL_MS = 150;
const POSTPROCESS_LINE_RE =
  /^\[(?:Merger|ExtractAudio|VideoConvertor|VideoRemuxer|Fixup[^\]]*|EmbedThumbnail|EmbedSubtitle|Metadata|SponsorBlock|ModifyChapters|SplitChapters)\]/;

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

interface JobRunPreparation {
  binPath: string;
  runningJob: RunningJob;
  network: NetworkOptions;
  retryLimit: number;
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
    if (!Array.isArray(ids)) throw new Error("Queue order must be an array");
    if (ids.some((id) => typeof id !== "string")) {
      throw new Error("Queue order must contain job ids");
    }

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

    const persistedDb = this.db as
      | (JobsDb & { setQueueOrder?: (orderedIds: string[]) => void })
      | null;
    if (persistedDb?.setQueueOrder) {
      persistedDb.setQueueOrder([...reordered]);
    }

    this.queue = reordered;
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
    const outcome = await this.runWithRetries(id, preparation);
    this.finalizeJobRun(id, outcome);
  }

  private async prepareJobRun(id: string): Promise<JobRunPreparation | null> {
    const job = this.jobs.get(id);
    if (!job || job.state === "cancelled" || job.state === "pausing" || job.state === "paused") {
      return null;
    }

    let binPath: string;
    try {
      binPath = (await this.ytdlp.ensure()).path;
    } catch (error) {
      this.setJobState(id, "failed", `yt-dlp not available: ${error}`);
      return null;
    }

    const runningJob: RunningJob = {
      proc: null,
      pauseRequested: false,
      cancelRequested: false,
      retryTimer: null,
      wakeRetryWait: null,
      attempt: 0,
      tracker: newStreamTracker(),
    };
    this.running.set(id, runningJob);
    this.setJobState(id, "running", null);
    const network = this.networkForSpec(job.spec);
    return {
      binPath,
      runningJob,
      network,
      retryLimit: automaticRetryAttempts(network.retries),
    };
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
            ? retryableFailureReason(exitCode, lastStderrLine, job?.logTail ?? [])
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
    const args: string[] = [
      "--ignore-config",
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
    const positions = new Map(this.queue.map((id, index) => [id, index]));
    const changed: Job[] = [];
    for (const job of this.jobs.values()) {
      const nextPosition = positions.get(job.id) ?? null;
      if (job.queuePosition === nextPosition) continue;
      job.queuePosition = nextPosition;
      changed.push(job);
    }
    if (!changed.length) return;
    if (persist) {
      const batchDb = this.db as
        | (JobsDb & { upsertMany?: (jobs: Job[]) => void })
        | null;
      if (batchDb?.upsertMany) {
        batchDb.upsertMany(changed);
      } else {
        for (const job of changed) this.db?.upsert(job);
      }
    }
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
    });
  }
}
