import type { JobSpec, JobState, NetworkOptions } from "../shared/job.types";
import {
  accumulateProgress,
  newStreamTracker,
  parseFinalOutputPath,
  parseOutputPath,
  parseProgressLine,
} from "./download-progress";
import { retryDelayMs, retryableFailureReason } from "./download-failure";
import { prepareConversion, publishConversion } from "./conversion-output";
import { runYtdlpAttempt, type AttemptResult } from "./job-runner";
import type { JobStore } from "./job-store";
import { OWN_LOG_PREFIX, type ManagerEvents } from "./manager-events";
import type { RunningJob } from "./manager-runtime.types";
import { terminateProcessTree, type TerminationSignal } from "./process-tree";
import type { YtdlpBin } from "./ytdlp";
import { buildDownloadArgs } from "./ytdlp-args";

const FORCE_KILL_GRACE_MS = 5_000;
const POSTPROCESS_LINE_RE =
  /^\[(?:Merger|ExtractAudio|VideoConvertor|VideoRemuxer|Fixup[^\]]*|EmbedThumbnail|EmbedSubtitle|Metadata|SponsorBlock|ModifyChapters|SplitChapters)\]/;

export interface DownloadRun {
  runningJob: RunningJob;
  network: NetworkOptions;
  retryLimit: number;
  binPath: string;
}

interface FailureDetails {
  lastFailureLine: string | null;
  recentFailureLines: string[];
  lastExitCode: number | null;
}

export interface DownloadOutcome extends FailureDetails {
  state: JobState;
  error: string | null;
}

export function newRunningJob(forceOverwrites: boolean): RunningJob {
  return {
    proc: null,
    pauseRequested: false,
    cancelRequested: false,
    retryTimer: null,
    wakeRetryWait: null,
    forceKillTimer: null,
    forceOverwrites,
    tracker: newStreamTracker(),
  };
}

// Asks the job's process tree to stop. A polite signal is followed by a
// forced one if the process is still there after a grace period.
export function stopRunningJob(
  rj: RunningJob,
  signal: TerminationSignal,
): void {
  const proc = rj.proc;
  if (!proc) return;
  terminateProcessTree(proc, signal);
  if (signal === "SIGKILL" || rj.forceKillTimer) return;
  rj.forceKillTimer = setTimeout(() => {
    rj.forceKillTimer = null;
    if (rj.proc) terminateProcessTree(rj.proc, "SIGKILL");
  }, FORCE_KILL_GRACE_MS);
}

// Runs a job's yt-dlp attempts until one settles it: it completes, the user
// pauses or cancels it, or it fails in a way retrying will not fix.
export class DownloadAttempts {
  constructor(
    private readonly store: JobStore,
    private readonly updates: ManagerEvents,
    private readonly ytdlp: YtdlpBin,
  ) {}

  async run(id: string, run: DownloadRun): Promise<DownloadOutcome> {
    const rj = run.runningJob;
    let failure: FailureDetails = {
      lastFailureLine: null,
      recentFailureLines: [],
      lastExitCode: 1,
    };
    for (let attempt = 0; ; attempt++) {
      const result = await this.attempt(id, run, attempt);
      const settled = settledState(rj, result.exitCode);
      if (settled) return { ...failure, state: settled, error: null };
      if (result.outputError)
        return { ...failure, state: "failed", error: result.outputError };
      failure = {
        lastFailureLine: result.lastStderrLine,
        recentFailureLines: result.recentStderrLines,
        lastExitCode: result.exitCode,
      };
      const delay = this.retryDelay(id, attempt, run.retryLimit, result);
      if (delay === null) return { ...failure, state: "failed", error: null };
      if (!(await waitForRetryDelay(rj, delay))) {
        const state = rj.pauseRequested ? "paused" : "cancelled";
        return { ...failure, state, error: null };
      }
    }
  }

  private async attempt(
    id: string,
    { binPath, runningJob, network, retryLimit }: DownloadRun,
    attempt: number,
  ): Promise<AttemptResult> {
    this.updates.note(id, `attempt ${attempt + 1}/${retryLimit + 1} started`);
    const result = await this.runAttempt(id, binPath, runningJob, network);
    runningJob.forceOverwrites = false;
    this.updates.note(
      id,
      result.exitCode === null
        ? `attempt ${attempt + 1} ended without an exit code (killed or crashed)`
        : `attempt ${attempt + 1} exited with code ${result.exitCode}`,
    );
    return result;
  }

  // How long to wait before the next attempt, or null to give up.
  private retryDelay(
    id: string,
    attempt: number,
    retryLimit: number,
    { exitCode, lastStderrLine }: AttemptResult,
  ): number | null {
    const canRetry = attempt < retryLimit;
    const logTail = this.store.get(id)?.logTail ?? [];
    const reason = canRetry
      ? retryableFailureReason(exitCode, lastStderrLine, ytdlpLines(logTail))
      : null;
    if (!reason) {
      this.updates.note(
        id,
        canRetry
          ? "not retrying automatically: the failure does not look temporary"
          : "not retrying automatically: attempts exhausted",
      );
      return null;
    }
    const delay = retryDelayMs(attempt + 1);
    this.updates.note(
      id,
      `${reason}; retrying in ${Math.round(delay / 1000)}s (attempt ${attempt + 2}/${retryLimit + 1})`,
    );
    return delay;
  }

  private buildArgs(
    spec: JobSpec,
    network: NetworkOptions,
    jobId: string,
    forceOverwrites: boolean,
  ): string[] {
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
    network: NetworkOptions,
  ): Promise<AttemptResult> {
    const job = this.store.get(id);
    if (!job) {
      return {
        exitCode: null,
        lastStderrLine: "Job not found",
        recentStderrLines: ["Job not found"],
      };
    }
    rj.tracker = newStreamTracker();
    let conversion: Awaited<ReturnType<typeof prepareConversion>>;
    try {
      conversion = await prepareConversion(
        job.spec,
        id,
        rj.forceOverwrites ? null : job.outputFile,
      );
    } catch (error) {
      return outputFailure(error);
    }
    if (rj.pauseRequested || rj.cancelRequested) {
      return { exitCode: null, lastStderrLine: null, recentStderrLines: [] };
    }
    const { spec, workspace } = conversion;
    const args = this.buildArgs(spec, network, id, rj.forceOverwrites);
    const outputs = new Set<string>();
    this.updates.note(
      id,
      `command: yt-dlp ${redactProxyCredentials(args).join(" ")}`,
    );
    const result = await runYtdlpAttempt({
      binPath,
      args,
      onSpawn: (proc) => {
        rj.proc = proc;
      },
      onLine: (line) => {
        const output = workspace ? parseFinalOutputPath(line) : null;
        if (output) outputs.add(output);
        return this.handleLine(id, rj, line, !workspace);
      },
    });
    rj.proc = null;
    if (rj.forceKillTimer) {
      clearTimeout(rj.forceKillTimer);
      rj.forceKillTimer = null;
    }
    const complete =
      result.exitCode === 0 && !rj.pauseRequested && !rj.cancelRequested;
    if (!workspace || (!complete && outputs.size === 0)) return result;
    try {
      job.outputFile = await publishConversion(workspace, outputs, complete);
    } catch (error) {
      return outputFailure(error);
    }
    return result;
  }

  // Applies one line of yt-dlp output to the job. Returns the line to keep
  // as recent output, or null to skip it.
  private handleLine(
    id: string,
    rj: RunningJob,
    raw: string,
    trackOutput: boolean,
  ): string | null {
    const job = this.store.get(id);
    if (!job) return null;
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (!line.trim()) return null;
    const progress = parseProgressLine(line);
    if (progress) {
      job.progress = accumulateProgress(rj.tracker, progress);
      this.updates.emitProgress(id);
      return line;
    }
    const outPath = trackOutput ? parseOutputPath(line) : null;
    if (outPath) {
      job.outputFile = outPath;
      this.store.save(job);
    }
    if (job.progress.stage !== "processing" && POSTPROCESS_LINE_RE.test(line)) {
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
    return line;
  }
}

// The state a finished attempt leaves the job in, if it settles the job.
function settledState(
  rj: RunningJob,
  exitCode: number | null,
): JobState | null {
  if (rj.cancelRequested) return "cancelled";
  if (rj.pauseRequested) return "paused";
  if (exitCode === 0) return "completed";
  return null;
}

// Resolves true when the delay passes, or false at once if the job is
// paused or cancelled meanwhile.
function waitForRetryDelay(rj: RunningJob, delayMs: number): Promise<boolean> {
  if (rj.cancelRequested || rj.pauseRequested) return Promise.resolve(false);
  let resolve!: (ok: boolean) => void;
  const waited = new Promise<boolean>((done) => {
    resolve = done;
  });
  const finish = () => {
    if (rj.retryTimer) clearTimeout(rj.retryTimer);
    rj.retryTimer = null;
    rj.wakeRetryWait = null;
    resolve(!rj.cancelRequested && !rj.pauseRequested);
  };
  rj.wakeRetryWait = finish;
  rj.retryTimer = setTimeout(finish, delayMs);
  return waited;
}

// Fetchlane's own notes quote yt-dlp arguments, which must not be mistaken
// for yt-dlp output when deciding whether a failure is worth retrying.
function ytdlpLines(lines: readonly string[]): string[] {
  return lines.filter((line) => !line.startsWith(OWN_LOG_PREFIX));
}

function redactProxyCredentials(args: readonly string[]): string[] {
  return args.map((arg, index) =>
    args[index - 1] === "--proxy" ? redactProxyUrl(arg) : arg,
  );
}

function redactProxyUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.username) url.username = "***";
    if (url.password) url.password = "***";
    return url.toString();
  } catch {
    return "***";
  }
}

function outputFailure(error: unknown): AttemptResult {
  const line = `Could not save download output: ${error instanceof Error ? error.message : String(error)}`;
  return {
    exitCode: 1,
    lastStderrLine: line,
    recentStderrLines: [line],
    outputError: line,
  };
}
