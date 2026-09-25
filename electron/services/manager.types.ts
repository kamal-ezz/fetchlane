import type { SponsorBlockConfig } from "../core/preferences.types";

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
  fragmentIndex?: number | null;
  fragmentCount?: number | null;
  stage?: DownloadStage | null;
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
  concurrentFragments: 1,
  proxy: "",
};

export interface CollectionContext {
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
  presetId: string | null;
  extraArgs: string[];
  title: string | null;
  playlistItems: string | null;
  // The page a scanned stream was found on, sent as Referer when downloading.
  referer?: string | null;
  networkOptions?: Partial<NetworkOptions> | null;
  collection?: CollectionContext | null;
  sponsorblock?: SponsorBlockConfig | null;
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
