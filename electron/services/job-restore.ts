import { validateJobSpec } from "../core/validation/schemas";
import type { JobSpec, JobState } from "../shared/job.types";

export const UNRESTORABLE_JOB_ERROR =
  "This download could not be restored because its saved options are no longer valid.";

export interface RestoredSpec {
  spec: JobSpec;
  state: JobState | null;
  error: string | null;
}

export function restorePersistedSpec(rawSpec: string): RestoredSpec {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawSpec);
    // Queue entries store the resolved format and arguments.
    if (parsed && typeof parsed === "object")
      Reflect.deleteProperty(parsed, "presetId");
    return { spec: validateJobSpec(parsed), state: null, error: null };
  } catch {
    return {
      spec: {
        url: "",
        format: null,
        outputTemplate: null,
        outputDir: "",
        extraArgs: [],
        title: displayTitle(parsed),
        playlistItems: null,
      },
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
