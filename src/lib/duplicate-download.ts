import type { Job, JobSpec } from "@/lib/types";
import { createStore, useStore } from "@/stores/store";

export interface DuplicateDownloadPrompt {
  spec: JobSpec;
  copyNumber: number;
}

const prompt = createStore<DuplicateDownloadPrompt | null>(null);
let resolvePending: ((confirmed: boolean) => void) | null = null;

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

function sameArguments(left: string[], right: string[]): boolean {
  return (
    left.length === right.length && left.every((value, i) => value === right[i])
  );
}

export function isDuplicateDownload(
  existing: JobSpec,
  incoming: JobSpec,
): boolean {
  return (
    normalizeUrl(existing.url) === normalizeUrl(incoming.url) &&
    normalizeOutputDir(existing.outputDir) ===
      normalizeOutputDir(incoming.outputDir) &&
    (existing.format?.trim() || null) === (incoming.format?.trim() || null) &&
    (existing.playlistItems?.trim() || null) ===
      (incoming.playlistItems?.trim() || null) &&
    (existing.downloadEngine ?? "ytdlp") ===
      (incoming.downloadEngine ?? "ytdlp") &&
    sameArguments(existing.extraArgs, incoming.extraArgs)
  );
}

export function duplicateCount(jobs: Iterable<Job>, incoming: JobSpec): number {
  let count = 0;
  for (const job of jobs) {
    if (
      job.state !== "failed" &&
      job.state !== "cancelled" &&
      isDuplicateDownload(job.spec, incoming)
    ) {
      count += 1;
    }
  }
  return count;
}

export function copyOutputTemplate(
  template: string | null,
  copyNumber: number,
): string {
  const suffix = ` (copy ${copyNumber})`;
  if (!template?.trim()) return `%(title)s${suffix}.%(ext)s`;
  const extension = ".%(ext)s";
  const index = template.lastIndexOf(extension);
  return index >= 0
    ? `${template.slice(0, index)}${suffix}${template.slice(index)}`
    : `${template}${suffix}`;
}

export function requestDuplicateConfirmation(
  spec: JobSpec,
  copyNumber: number,
): Promise<boolean> {
  if (prompt.getSnapshot()) {
    return Promise.reject(
      new Error("A duplicate download confirmation is already open."),
    );
  }
  prompt.set({ spec, copyNumber });
  return new Promise((resolve) => {
    resolvePending = resolve;
  });
}

export function resolveDuplicateConfirmation(confirmed: boolean) {
  const resolve = resolvePending;
  resolvePending = null;
  prompt.set(null);
  resolve?.(confirmed);
}

export function useDuplicateDownloadPrompt(): DuplicateDownloadPrompt | null {
  return useStore(prompt);
}
