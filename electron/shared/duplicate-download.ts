import type { JobSpec } from "./job.types";
import { videoPresetArgs, videoPresetContainer } from "./video-preset";

function normalizeUrl(value: string): string {
  const url = URL.parse(value);
  if (!url) return value.trim();
  url.hash = "";
  return url.href;
}

function normalizeOutputDir(value: string): string {
  const trimmed = value.trim();
  return trimmed.replace(/[\\/]+$/, "") || trimmed;
}

export function duplicateDownloadKey(spec: JobSpec): string {
  const container = videoPresetContainer(spec);
  return keyWithArguments(
    spec,
    container ? ["--merge-output-format", container] : spec.extraArgs,
  );
}

export function alternateDuplicateDownloadKey(spec: JobSpec): string | null {
  const container = videoPresetContainer(spec);
  // Earlier builds indexed the preset with all of its conversion arguments.
  return container ? keyWithArguments(spec, videoPresetArgs(container)) : null;
}

function keyWithArguments(spec: JobSpec, args: string[]): string {
  return JSON.stringify([
    normalizeUrl(spec.url),
    normalizeOutputDir(spec.outputDir),
    spec.format?.trim() || null,
    spec.playlistItems?.trim() || null,
    args,
  ]);
}
