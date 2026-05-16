export type JobState =
  | "queued"
  | "running"
  | "pausing"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export interface Progress {
  downloadedBytes: number | null;
  totalBytes: number | null;
  totalBytesEstimate: number | null;
  speedBps: number | null;
  etaSeconds: number | null;
  percent: number | null;
}

export interface JobSpec {
  url: string;
  format: string | null;
  outputTemplate: string | null;
  outputDir: string;
  presetId: string | null;
  extraArgs: string[];
  title: string | null;
  /** yt-dlp --playlist-items range; null for whole playlist or single video. */
  playlistItems: string | null;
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
  source: "system" | "managed" | "custom";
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

export type SubtitleMode =
  | "none"
  | "embed"
  | "write"
  | "auto-embed"
  | "auto-write";

export interface SubtitleConfig {
  mode: SubtitleMode;
  /** Comma-separated language list, e.g. "en,en.*". yt-dlp default if empty. */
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
  /** Container to recode the video into (e.g. "mp4", "mkv"). null = no recode. */
  recodeVideo: string | null;
}

export interface Preset {
  id: string;
  name: string;
  /** yt-dlp -f selector */
  format: string;
  /** Override default output dir if set */
  outputDir: string | null;
  /** Output -o template */
  outputTemplate: string | null;
  /** Extra args, whitespace-split */
  extraArgs: string[];
  subtitles: SubtitleConfig;
  sponsorblock: SponsorBlockConfig;
  postprocessing: PostprocessingConfig;
}

export interface Settings {
  outputDir: string;
  maxConcurrent: number;
  autoUpdateYtdlp: boolean;
  customYtdlpPath: string | null;
  cookiesFromBrowser: string | null;
  /** When true, pass --download-archive to skip already-fetched items. */
  useDownloadArchive: boolean;
  /** yt-dlp --limit-rate value, e.g. "5M". Empty = unlimited. */
  rateLimit: string;
  /** yt-dlp --retries (and --fragment-retries). */
  retries: number;
  /** yt-dlp -N concurrent fragment downloads. */
  concurrentFragments: number;
  /** yt-dlp --proxy URL. Empty = no proxy. */
  proxy: string;
}
