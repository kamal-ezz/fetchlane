export {
  isTerminal,
  TERMINAL_JOB_STATES,
} from "../../electron/services/manager.types";

export type {
  CollectionContext,
  DownloadStage,
  Job,
  JobSpec,
  JobState,
  Progress,
} from "../../electron/services/manager.types";

export type {
  ProbeEntry,
  ProbeFormat,
  ProbeResult,
} from "../../electron/services/ytdlp";

export type {
  CapabilityKind,
  ExtractionBackend,
  ExtractionCapability,
  ExtractionResult,
  ResolvedMediaSource,
} from "../../electron/extract/types";

export type { StorageCheck } from "../../electron/services/storage";

export type {
  PostprocessingConfig,
  Preset,
  RecodeFormat,
  SponsorBlockAction,
  SponsorBlockCategory,
  SponsorBlockConfig,
  SubtitleConfig,
  SubtitleMode,
} from "../../electron/core/preset.types";

export {
  RECODE_FORMATS,
  SPONSORBLOCK_ACTIONS,
  SPONSORBLOCK_CATEGORIES,
  SUBTITLE_MODES,
} from "../../electron/core/preset.types";

export type {
  CookieBrowser,
  HistoryRetentionDays,
} from "../../electron/core/preferences.types";

export {
  COOKIE_BROWSERS,
  HISTORY_RETENTION_DAYS,
  isCookieBrowser,
  isHistoryRetentionDays,
} from "../../electron/core/preferences.types";

export type Settings =
  import("../../electron/core/preferences.types").Preferences;
