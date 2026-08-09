import type { ChildProcess } from "node:child_process";
import { retryDelayMs } from "./download-failure";
import { isRetryableDirectDownloadError } from "./direct-download-error";
import type {
  DirectDownloadCheckpoint,
  DirectDownloadProgress,
} from "./direct-download.types";
import { isHlsFallbackError } from "./hls-download-error";
import type {
  HlsDownloadCheckpoint,
  HlsDownloadProgress,
  HlsRequestSession,
} from "./hls-download.types";
import type { RunningJob } from "./manager-runtime.types";
import type { JobSpec, JobState, NetworkOptions } from "./manager.types";

type NativeState = Extract<
  JobState,
  "completed" | "failed" | "paused" | "cancelled"
>;

interface NativeAttemptOptions<Checkpoint> {
  jobId: string;
  spec: JobSpec;
  network: NetworkOptions;
  retryLimit: number;
  runningJob: RunningJob;
  checkpoint: Checkpoint | null;
  appendLog(line: string): void;
  waitForRetry(delayMs: number): Promise<boolean>;
}

export interface DirectAttemptOptions
  extends NativeAttemptOptions<DirectDownloadCheckpoint> {
  onCheckpoint(checkpoint: DirectDownloadCheckpoint): void;
  onProgress(progress: DirectDownloadProgress): void;
  onCompleted(result: {
    outputPath: string;
    downloadedBytes: number;
    totalBytes: number | null;
  }): void;
}

export interface HlsAttemptOptions
  extends NativeAttemptOptions<HlsDownloadCheckpoint> {
  requestSession?: HlsRequestSession;
  onProcess(process: ChildProcess | null): void;
  onCheckpoint(checkpoint: HlsDownloadCheckpoint): void;
  onProgress(progress: HlsDownloadProgress): void;
  onCompleted(result: {
    outputPath: string;
    downloadedBytes: number;
    totalBytes: number;
  }): void;
}

export interface DirectAttemptOutcome {
  state: NativeState;
  errorMessage: string | null;
  checkpoint: DirectDownloadCheckpoint | null;
}

export interface HlsAttemptOutcome {
  state: NativeState;
  errorMessage: string | null;
  fallbackReason: string | null;
  checkpoint: HlsDownloadCheckpoint | null;
}

export async function runDirectAttempts(
  options: DirectAttemptOptions,
): Promise<DirectAttemptOutcome> {
  const { runDirectDownload } = await import("./direct-download.js");
  let checkpoint = options.checkpoint;
  let state: NativeState = "failed";
  let errorMessage: string | null = null;
  for (let attempt = 0; ; attempt++) {
    options.runningJob.attempt = attempt + 1;
    const abortController = new AbortController();
    options.runningJob.abortController = abortController;
    try {
      const result = await runDirectDownload({
        jobId: options.jobId,
        url: options.spec.url,
        outputDir: options.spec.outputDir,
        title: options.spec.title,
        outputTemplate: options.spec.outputTemplate,
        connections: options.network.concurrentFragments,
        rateLimit: options.network.rateLimit,
        proxy: options.network.proxy,
        requestContext: options.spec.requestContext,
        checkpoint,
        signal: abortController.signal,
        onCheckpoint: (nextCheckpoint) => {
          checkpoint = nextCheckpoint;
          options.onCheckpoint(nextCheckpoint);
        },
        onProgress: options.onProgress,
      });
      options.onCompleted(result);
      state = "completed";
      break;
    } catch (error) {
      if (options.runningJob.cancelRequested) {
        state = "cancelled";
        break;
      }
      if (options.runningJob.pauseRequested) {
        state = "paused";
        break;
      }
      errorMessage =
        error instanceof Error
          ? error.message
          : "The direct download stopped unexpectedly.";
      if (
        attempt >= options.retryLimit ||
        !isRetryableDirectDownloadError(error)
      ) {
        state = "failed";
        break;
      }
      const delay = retryDelayMs(attempt + 1);
      options.appendLog(
        `Temporary network issue; retrying in ${Math.round(delay / 1000)}s (attempt ${attempt + 2}/${options.retryLimit + 1})`,
      );
      if (!(await options.waitForRetry(delay))) {
        state = options.runningJob.pauseRequested ? "paused" : "cancelled";
        break;
      }
    } finally {
      options.runningJob.abortController = null;
    }
  }
  return { state, errorMessage, checkpoint };
}

export async function runHlsAttempts(
  options: HlsAttemptOptions,
): Promise<HlsAttemptOutcome> {
  const { runHlsDownload } = await import("./hls-download.js");
  let checkpoint = options.checkpoint;
  let state: NativeState = "failed";
  let errorMessage: string | null = null;
  let fallbackReason: string | null = null;
  for (let attempt = 0; ; attempt++) {
    options.runningJob.attempt = attempt + 1;
    const abortController = new AbortController();
    options.runningJob.abortController = abortController;
    try {
      const result = await runHlsDownload({
        jobId: options.jobId,
        url: options.spec.url,
        outputDir: options.spec.outputDir,
        title: options.spec.title,
        outputTemplate: options.spec.outputTemplate,
        connections: options.network.concurrentFragments,
        rateLimit: options.network.rateLimit,
        proxy: options.network.proxy,
        requestContext: options.spec.requestContext,
        requestSession: options.requestSession,
        checkpoint,
        signal: abortController.signal,
        onProcess: options.onProcess,
        onCheckpoint: (nextCheckpoint) => {
          checkpoint = nextCheckpoint;
          options.onCheckpoint(nextCheckpoint);
        },
        onProgress: options.onProgress,
      });
      options.onCompleted(result);
      state = "completed";
      break;
    } catch (error) {
      if (options.runningJob.cancelRequested) {
        state = "cancelled";
        break;
      }
      if (options.runningJob.pauseRequested) {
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
      if (
        attempt >= options.retryLimit ||
        !isRetryableDirectDownloadError(error)
      ) {
        state = "failed";
        break;
      }
      const delay = retryDelayMs(attempt + 1);
      options.appendLog(
        `Temporary HLS network issue; retrying in ${Math.round(delay / 1000)}s (attempt ${attempt + 2}/${options.retryLimit + 1})`,
      );
      if (!(await options.waitForRetry(delay))) {
        state = options.runningJob.pauseRequested ? "paused" : "cancelled";
        break;
      }
    } finally {
      options.runningJob.abortController = null;
      options.onProcess(null);
    }
  }
  return { state, errorMessage, fallbackReason, checkpoint };
}
