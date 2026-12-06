import {
  DOWNLOAD_QUALITY_VALUES,
  type DownloadQualityOptions,
} from "./preferences.types";
import type { JobSpec } from "./job.types";

type Container = "mp4" | "webm";

export function videoPresetSelector(
  quality: DownloadQualityOptions["quality"],
  type: Container,
): string {
  const cap =
    quality === "best" || quality === "audio" ? "" : `[height<=${quality}]`;
  const fallback = cap ? `best${cap}/best` : "best";
  const audio = type === "mp4" ? "m4a" : "webm";
  return `bv*${cap}[ext=${type}]+ba[ext=${audio}]/b${cap}[ext=${type}]/${fallback}`;
}

export function videoPresetContainer(
  spec: Pick<JobSpec, "format" | "extraArgs">,
): Container | null {
  const [merge, type, recode, target] = spec.extraArgs;
  if (merge !== "--merge-output-format" || (type !== "mp4" && type !== "webm"))
    return null;
  if (
    spec.extraArgs.length !== 2 &&
    !(
      spec.extraArgs.length === 4 &&
      recode === "--recode-video" &&
      target === type
    )
  )
    return null;
  return DOWNLOAD_QUALITY_VALUES.some(
    (quality) => videoPresetSelector(quality, type) === spec.format?.trim(),
  )
    ? type
    : null;
}

export function videoPresetArgs(type: Container): string[] {
  return ["--merge-output-format", type, "--recode-video", type];
}
