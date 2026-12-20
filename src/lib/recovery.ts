import type { Job } from "./types";

// Keep the suggested action and the focused field in the editor in sync.
export function recoveryAction(job: Job) {
  if (!job.spec.url) return { field: "url", label: "Edit download" };
  const message = job.state === "failed" ? (job.error ?? "") : "";
  if (
    /space|folder|output|destination|writable|save the download/i.test(message)
  )
    return { field: "outputDir", label: "Change folder" };
  if (/format|merg|convert/i.test(message))
    return { field: "format", label: "Choose another format" };
  return { field: "url", label: "Edit options" };
}
