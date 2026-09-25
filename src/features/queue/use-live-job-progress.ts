import type { Job, JobState, Progress } from "@/lib/types";

export interface LiveJobProgress {
  active: boolean;
  downloadedBytes: number | null;
  etaSeconds: number | null;
  fragmentCount: number | null;
  fragmentIndex: number | null;
  indeterminate: boolean;
  percent: number | null;
  processing: boolean;
  showBar: boolean;
  speedBps: number | null;
  stage: string | null;
  totalBytes: number | null;
}

export function progressColor(state: JobState): string {
  switch (state) {
    case "running":
      return "var(--accent)";
    case "pausing":
    case "paused":
      return "var(--warn)";
    case "completed":
      return "var(--ok)";
    case "failed":
      return "var(--danger)";
    case "queued":
    case "cancelled":
      return "var(--muted)";
  }
}

export function useLiveJobProgress(
  job: Job,
  currentProgress: Progress = job.progress,
): LiveJobProgress {
  const {
    downloadedBytes,
    totalBytes,
    totalBytesEstimate,
    speedBps,
    etaSeconds,
  } = currentProgress;

  const active = ["running", "pausing", "paused"].includes(job.state);
  const stage =
    job.state === "running" ? (currentProgress.stage ?? null) : null;
  const total = totalBytes ?? totalBytesEstimate;
  const percent = progressPercent(job, currentProgress, total);

  const indeterminate = percent === null && job.state !== "completed";

  return {
    active,
    downloadedBytes,
    etaSeconds,
    fragmentCount: currentProgress.fragmentCount ?? null,
    fragmentIndex: currentProgress.fragmentIndex ?? null,
    indeterminate,
    percent,
    processing: stage === "processing",
    showBar:
      (active || job.state === "completed" || job.state === "queued") &&
      (percent !== null || job.state === "running"),
    speedBps,
    stage,
    totalBytes: total,
  };
}

function progressPercent(
  job: Job,
  progress: Progress,
  total: number | null,
): number | null {
  if (job.state === "completed") return 100;
  if (total !== null && total > 0 && progress.downloadedBytes !== null) {
    return Math.max(0, Math.min(100, (progress.downloadedBytes / total) * 100));
  }
  return progress.percent == null
    ? null
    : Math.max(0, Math.min(100, progress.percent));
}
