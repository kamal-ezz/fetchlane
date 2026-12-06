export {
  isTerminal,
  DEFAULT_NETWORK_OPTIONS,
  MAX_CONCURRENT_FRAGMENTS,
  MAX_NETWORK_RETRIES,
  TERMINAL_JOB_STATES,
} from "@shared/job.types";

export type {
  Job,
  JobSpec,
  JobState,
  Progress,
} from "@shared/job.types";

export type {
  DependencyId,
  ExtractionResult,
  HistoryPage,
  ProbeEntry,
  ProbeFormat,
  ProbeResult,
  RuntimeDependencyInfo,
  RuntimeInfo,
  StorageCheck,
  ToolSetup,
  YtdlpUpdateInfo,
} from "@shared/ipc";

export type {
  DownloadQualityOptions,
  HistoryRetentionDays,
  SponsorBlockCategory,
  SponsorBlockConfig,
} from "@shared/preferences.types";

export {
  COOKIE_BROWSERS,
  DEFAULT_DOWNLOAD_QUALITY,
  DOWNLOAD_QUALITY_VALUES,
  DOWNLOAD_TYPE_VALUES,
  DEFAULT_MAX_CONCURRENT,
  MAX_CONCURRENT_LIMIT,
  MAX_RECENT_OUTPUT_DIRS,
  SPONSORBLOCK_ACTIONS,
  SPONSORBLOCK_CATEGORIES,
  isHistoryRetentionDays,
} from "@shared/preferences.types";

export type Settings = import("@shared/preferences.types").Preferences;
