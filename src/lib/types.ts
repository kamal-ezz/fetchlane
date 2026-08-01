export type JobState =
  | "queued"
  | "running"
  | "pausing"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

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

export interface JobNetworkOptions {
  rateLimit?: string;
  retries?: number;
  concurrentFragments?: number;
  proxy?: string;
}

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
  networkOptions?: JobNetworkOptions | null;
  collection?: CollectionContext | null;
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

export interface ProbeFormat {
  formatId: string;
  ext: string | null;
  resolution: string | null;
  fps: number | null;
  vcodec: string | null;
  acodec: string | null;
  filesize: number | null;
  filesizeApprox: number | null;
  tbr: number | null;
  abr: number | null;
  note: string | null;
}

export interface ProbeEntry {
  url: string;
  title: string | null;
  duration: number | null;
  thumbnail: string | null;
  uploader: string | null;
}

export interface ProbeResult {
  kind: "video" | "playlist";
  title: string | null;
  uploader: string | null;
  duration: number | null;
  thumbnail: string | null;
  formats: ProbeFormat[];
  entries: ProbeEntry[];
  originalUrl: string;
}

export type ExtractionBackend = "ytdlp" | "generic" | "ajax" | "browser" | "adapter";

export type CapabilityKind =
  | "supported"
  | "fallback"
  | "unsupported"
  | "drm"
  | "auth"
  | "blocked";

export interface ExtractionCapability {
  kind: CapabilityKind;
  reason: string | null;
  backend: ExtractionBackend | null;
}

export interface ResolvedMediaSource {
  url: string;
  kind: "direct" | "hls" | "dash";
  formatId?: string;
  headers?: Record<string, string>;
}

export interface ExtractionResult {
  requestedUrl: string;
  backend: ExtractionBackend;
  capability: ExtractionCapability;
  probe: ProbeResult | null;
  sources: ResolvedMediaSource[];
  warnings: string[];
}

export interface YtdlpInfo {
  path: string;
  version: string;
  source: "system";
  latestKnown: string | null;
}

export interface YtdlpStatus {
  info: YtdlpInfo | null;
  phase: "idle" | "checking" | "updating" | "ready" | "error";
  latestKnown: string | null;
  updateAvailable: boolean;
  updateSupported: boolean;
  message: string | null;
  error: string | null;
  checkedAt: number | null;
}

export interface StorageCheck {
  status: "ready" | "warning" | "error";
  directory: string;
  requiredBytes: number | null;
  freeBytes: number | null;
  message: string;
  error: string | null;
}

export type SubtitleMode =
  | "none"
  | "embed"
  | "write"
  | "auto-embed"
  | "auto-write";

export interface SubtitleConfig {
  mode: SubtitleMode;
  langs: string;
}

export type SponsorBlockAction = "none" | "mark" | "remove";

export const SPONSORBLOCK_CATEGORIES = [
  "sponsor",
  "intro",
  "outro",
  "selfpromo",
  "interaction",
  "preview",
  "music_offtopic",
  "filler",
] as const;

export type SponsorBlockCategory = (typeof SPONSORBLOCK_CATEGORIES)[number];

export interface SponsorBlockConfig {
  action: SponsorBlockAction;
  categories: SponsorBlockCategory[];
}

export interface PostprocessingConfig {
  embedMetadata: boolean;
  embedThumbnail: boolean;
  embedChapters: boolean;
  writeThumbnail: boolean;
  writeInfoJson: boolean;
  splitChapters: boolean;
  recodeVideo: string | null;
}

export interface Preset {
  id: string;
  name: string;
  format: string;
  outputDir: string | null;
  outputTemplate: string | null;
  extraArgs: string[];
  subtitles: SubtitleConfig;
  sponsorblock: SponsorBlockConfig;
  postprocessing: PostprocessingConfig;
}

export interface Settings {
  outputDir: string;
  recentOutputDirs: string[];
  maxConcurrent: number;
  cookiesFromBrowser: string | null;
  rateLimit: string;
  retries: number;
  concurrentFragments: number;
  proxy: string;
  desktopNotifications: boolean;
  historyRetentionDays: 0 | 7 | 30 | 90 | 180 | 365;
}
