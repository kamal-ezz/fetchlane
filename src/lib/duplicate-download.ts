import { useSyncExternalStore } from "react";
import type { Job, JobSpec } from "@/lib/types";

export interface DuplicateDownloadPrompt {
  spec: JobSpec;
  copyNumber: number;
}

let pending: DuplicateDownloadPrompt | null = null;
let resolvePending: ((confirmed: boolean) => void) | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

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
  return left.length === right.length && left.every((value, i) => value === right[i]);
}

/** The output template is deliberately excluded: a renamed copy is still the
 * same source, type, quality, and destination and should prompt again. */
export function isDuplicateDownload(existing: JobSpec, incoming: JobSpec): boolean {
  return (
    normalizeUrl(existing.url) === normalizeUrl(incoming.url) &&
    normalizeOutputDir(existing.outputDir) === normalizeOutputDir(incoming.outputDir) &&
    (existing.format?.trim() || null) === (incoming.format?.trim() || null) &&
    (existing.playlistItems?.trim() || null) ===
      (incoming.playlistItems?.trim() || null) &&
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

export function copyOutputTemplate(template: string | null, copyNumber: number): string {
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
  if (pending) {
    return Promise.reject(new Error("A duplicate download confirmation is already open."));
  }
  pending = { spec, copyNumber };
  emit();
  return new Promise((resolve) => {
    resolvePending = resolve;
  });
}

export function resolveDuplicateConfirmation(confirmed: boolean) {
  const resolve = resolvePending;
  pending = null;
  resolvePending = null;
  emit();
  resolve?.(confirmed);
}

export function useDuplicateDownloadPrompt(): DuplicateDownloadPrompt | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => pending,
    () => pending,
  );
}
