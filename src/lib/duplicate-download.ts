import type { Job, JobSpec } from "@/lib/types";
import { createStore, useStore } from "@/stores/store";

export interface DuplicateDownloadPrompt {
  spec: JobSpec;
  copyNumber: number;
}

const prompt = createStore<DuplicateDownloadPrompt | null>(null);
let resolvePending: ((confirmed: boolean) => void) | null = null;

export {
  duplicateDownloadKey,
  isDuplicateDownload,
} from "../../electron/core/duplicate-download";
import { isDuplicateDownload } from "../../electron/core/duplicate-download";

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
