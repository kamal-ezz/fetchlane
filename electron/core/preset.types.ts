export const SUBTITLE_MODES = [
  "none",
  "embed",
  "write",
  "auto-embed",
  "auto-write",
] as const;

export type SubtitleMode = (typeof SUBTITLE_MODES)[number];

export interface SubtitleConfig {
  mode: SubtitleMode;
  langs: string;
}

export const SPONSORBLOCK_ACTIONS = ["none", "mark", "remove"] as const;

export type SponsorBlockAction = (typeof SPONSORBLOCK_ACTIONS)[number];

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

export const RECODE_FORMATS = ["mp4", "mkv", "webm", "mov", "avi"] as const;

export type RecodeFormat = (typeof RECODE_FORMATS)[number];

export interface PostprocessingConfig {
  embedMetadata: boolean;
  embedThumbnail: boolean;
  embedChapters: boolean;
  writeThumbnail: boolean;
  writeInfoJson: boolean;
  splitChapters: boolean;
  recodeVideo: RecodeFormat | null;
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
