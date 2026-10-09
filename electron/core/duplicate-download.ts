import type { JobSpec } from "../services/manager.types";

function normalizeUrl(value: string): string {
  try {
    const url = new URL(value);
    url.hash = "";
    return url.toString();
  } catch {
    return value.trim();
  }
}

function normalizeOutputDir(value: string): string {
  const trimmed = value.trim();
  return trimmed.replace(/[\\/]+$/, "") || trimmed;
}

export function isDuplicateDownload(
  existing: JobSpec,
  incoming: JobSpec,
): boolean {
  return duplicateDownloadKey(existing) === duplicateDownloadKey(incoming);
}

export function duplicateDownloadKey(spec: JobSpec): string {
  return JSON.stringify([
    normalizeUrl(spec.url),
    normalizeOutputDir(spec.outputDir),
    spec.format?.trim() || null,
    spec.playlistItems?.trim() || null,
    spec.extraArgs,
  ]);
}
