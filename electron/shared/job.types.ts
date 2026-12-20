import type { SponsorBlockConfig } from "./preferences.types";

export const MAX_ENQUEUE_BATCH = 500;
export const MAX_NETWORK_RETRIES = 100;
export const MAX_CONCURRENT_FRAGMENTS = 16;

export type JobState =
  | "queued"
  | "running"
  | "pausing"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export const TERMINAL_JOB_STATES = [
  "completed",
  "failed",
  "cancelled",
] as const satisfies readonly JobState[];

export function isTerminal(state: JobState): boolean {
  return (TERMINAL_JOB_STATES as readonly JobState[]).includes(state);
}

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

export function emptyProgress(): Progress {
  return {
    downloadedBytes: null,
    totalBytes: null,
    totalBytesEstimate: null,
    speedBps: null,
    etaSeconds: null,
    percent: null,
  };
}

export interface NetworkOptions {
  rateLimit: string;
  retries: number;
  concurrentFragments: number;
  proxy: string;
}

export const DEFAULT_NETWORK_OPTIONS: NetworkOptions = {
  rateLimit: "",
  retries: 10,
  concurrentFragments: 4,
  proxy: "",
};

interface CollectionContext {
  sourceUrl: string;
  title: string | null;
  index: number;
  total: number;
}

export interface JobSpec {
  url: string;
  format: string | null;
  outputTemplate: string | null;
  outputDir: string;
  extraArgs: string[];
  title: string | null;
  playlistItems: string | null;
  // The page a scanned stream was found on, sent as Referer when downloading.
  referer?: string | null;
  // Original page, which can differ from the frame that supplied Referer.
  sourcePage?: string;
  networkOptions?: Partial<NetworkOptions> | null;
  collection?: CollectionContext | null;
  sponsorblock?: SponsorBlockConfig | null;
}

export interface Job {
  id: string;
  spec: JobSpec;
  state: JobState;
  // A failed merge starts over in an isolated folder, then resumes there.
  restart?: "fresh" | "staged";
  progress: Progress;
  error: string | null;
  logTail: string[];
  outputFile: string | null;
  queuePosition: number | null;
  createdAt: number;
  finishedAt: number | null;
}
