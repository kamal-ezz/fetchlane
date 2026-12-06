import type { JobSpec } from "@/lib/types";
import { useStore } from "zustand";
import { createStore } from "@/stores/store";

export { duplicateDownloadKey } from "@shared/duplicate-download";

interface DuplicateDownloadPrompt {
  spec: JobSpec;
  copyNumber: number;
}

const prompt = createStore<DuplicateDownloadPrompt | null>(null);
let resolvePending: ((confirmed: boolean) => void) | null = null;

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
  if (prompt.getState()) {
    return Promise.reject(
      new Error("A duplicate download confirmation is already open."),
    );
  }
  prompt.replace({ spec, copyNumber });
  return new Promise((resolve) => {
    resolvePending = resolve;
  });
}

export function resolveDuplicateConfirmation(confirmed: boolean) {
  const resolve = resolvePending;
  resolvePending = null;
  prompt.replace(null);
  resolve?.(confirmed);
}

export function useDuplicateDownloadPrompt(): DuplicateDownloadPrompt | null {
  return useStore(prompt);
}
