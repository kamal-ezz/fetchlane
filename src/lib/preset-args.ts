import type {
  Preset,
  SubtitleConfig,
  SponsorBlockConfig,
  PostprocessingConfig,
} from "@/lib/types";

export function subtitleArgs(s: SubtitleConfig): string[] {
  if (s.mode === "none") return [];
  const args: string[] = [];
  const auto = s.mode.startsWith("auto");
  args.push(auto ? "--write-auto-subs" : "--write-subs");
  const langs = s.langs.trim() || "en";
  args.push("--sub-langs", langs);
  if (s.mode.endsWith("embed")) args.push("--embed-subs");
  return args;
}

export function sponsorblockArgs(s: SponsorBlockConfig): string[] {
  if (s.action === "none" || s.categories.length === 0) return [];
  const flag =
    s.action === "remove" ? "--sponsorblock-remove" : "--sponsorblock-mark";
  return [flag, s.categories.join(",")];
}

export function postprocessingArgs(p: PostprocessingConfig): string[] {
  const args: string[] = [];
  if (p.embedMetadata) args.push("--embed-metadata");
  if (p.embedThumbnail) args.push("--embed-thumbnail");
  if (p.embedChapters) args.push("--embed-chapters");
  if (p.writeThumbnail) args.push("--write-thumbnail");
  if (p.writeInfoJson) args.push("--write-info-json");
  if (p.splitChapters) args.push("--split-chapters");
  if (p.recodeVideo && p.recodeVideo.trim()) {
    args.push("--recode-video", p.recodeVideo.trim());
  }
  return args;
}

/** Convert a preset's structured fields into the yt-dlp args that should
 *  augment its free-form extraArgs at enqueue time. */
export function presetExtraArgs(p: Preset): string[] {
  return [
    ...subtitleArgs(p.subtitles),
    ...sponsorblockArgs(p.sponsorblock),
    ...postprocessingArgs(p.postprocessing),
    ...p.extraArgs,
  ];
}
