import { validateJobSpec } from "../core/validation/job-spec";
import type { JobSpec, JobState } from "./manager.types";

export const UNRESTORABLE_JOB_ERROR =
  "This download could not be restored because its saved options are no longer valid.";

export interface RestoredSpec {
  spec: JobSpec;
  state: JobState | null;
  error: string | null;
}

function placeholderSpec(): JobSpec {
  return {
    url: "",
    format: null,
    outputTemplate: null,
    outputDir: "",
    presetId: null,
    extraArgs: [],
    title: null,
    playlistItems: null,
  };
}

export function restorePersistedSpec(rawSpec: string): RestoredSpec {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawSpec);
  } catch {
    return {
      spec: placeholderSpec(),
      state: "failed",
      error: UNRESTORABLE_JOB_ERROR,
    };
  }

  try {
    return { spec: validateJobSpec(parsed), state: null, error: null };
  } catch {
    return {
      spec: { ...placeholderSpec(), title: displayTitle(parsed) },
      state: "failed",
      error: UNRESTORABLE_JOB_ERROR,
    };
  }
}

function displayTitle(parsed: unknown): string | null {
  if (!parsed || typeof parsed !== "object") return null;
  const candidate = (parsed as { title?: unknown; url?: unknown }).title;
  const fallback = (parsed as { url?: unknown }).url;
  const value = typeof candidate === "string" ? candidate : fallback;
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, 200)
    : null;
}
