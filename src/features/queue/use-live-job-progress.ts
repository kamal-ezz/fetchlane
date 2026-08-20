import { useEffect, useState } from "react";
import type { Job, JobState } from "@/lib/types";

interface ProgressClock {
  nowMs: number;
  anchorAtMs: number;
  lastProgressAtMs: number;
}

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

export function useLiveJobProgress(job: Job): LiveJobProgress {
  const [clock, setClock] = useState<ProgressClock>(() => createClock());
  const {
    downloadedBytes,
    totalBytes,
    totalBytesEstimate,
    speedBps,
    etaSeconds,
  } = job.progress;

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-anchors the clock whenever yt-dlp reports new progress
  useEffect(() => {
    const now = Date.now();
    setClock((previous) => ({
      nowMs: now,
      anchorAtMs: now,
      lastProgressAtMs:
        job.state === "running" ? now : previous.lastProgressAtMs,
    }));
  }, [
    downloadedBytes,
    totalBytes,
    totalBytesEstimate,
    speedBps,
    etaSeconds,
    job.state,
  ]);

  useEffect(() => {
    if (job.state !== "running") return;
    const timer = window.setInterval(() => {
      setClock((previous) => ({ ...previous, nowMs: Date.now() }));
    }, 120);
    return () => window.clearInterval(timer);
  }, [job.state]);

  const active = ["running", "pausing", "paused"].includes(job.state);
  const stage = job.state === "running" ? (job.progress.stage ?? null) : null;
  const total = totalBytes ?? totalBytesEstimate;
  const speed = projectedSpeed(job.state, speedBps, clock);
  const downloaded = projectedBytes(
    job.state,
    downloadedBytes,
    total,
    speed,
    clock,
  );
  const eta = projectedEta(
    job.state,
    etaSeconds,
    total,
    downloaded,
    speed,
    clock,
  );
  const percent = progressPercent(job, total, downloaded);

  const indeterminate = percent === null && job.state !== "completed";

  return {
    active,
    downloadedBytes: downloaded,
    etaSeconds: eta,
    fragmentCount: job.progress.fragmentCount ?? null,
    fragmentIndex: job.progress.fragmentIndex ?? null,
    indeterminate,
    percent,
    processing: stage === "processing",
    showBar:
      (active || job.state === "completed" || job.state === "queued") &&
      (percent !== null || job.state === "running"),
    speedBps: speed,
    stage,
    totalBytes: total,
  };
}

function createClock(): ProgressClock {
  const now = Date.now();
  return { nowMs: now, anchorAtMs: now, lastProgressAtMs: now };
}

function projectedSpeed(
  state: JobState,
  speed: number | null,
  clock: ProgressClock,
): number | null {
  if (state !== "running" || speed === null) return speed;
  const idleMs = clock.nowMs - clock.lastProgressAtMs;
  if (idleMs >= 6_000) return 0;
  if (idleMs <= 1_500) return speed;
  return Math.max(0, speed * (1 - (idleMs - 1_500) / 4_500));
}

function projectedBytes(
  state: JobState,
  downloaded: number | null,
  total: number | null,
  speed: number | null,
  clock: ProgressClock,
): number | null {
  if (state !== "running" || downloaded === null || !speed) return downloaded;
  const projected =
    downloaded + ((clock.nowMs - clock.anchorAtMs) / 1_000) * speed;
  return total === null
    ? Math.max(downloaded, projected)
    : Math.max(0, Math.min(total, projected));
}

function projectedEta(
  state: JobState,
  eta: number | null,
  total: number | null,
  downloaded: number | null,
  speed: number | null,
  clock: ProgressClock,
): number | null {
  if (state !== "running") return eta;
  if (total !== null && downloaded !== null && speed && speed > 0) {
    return Math.max(0, (total - downloaded) / speed);
  }
  return eta === null
    ? null
    : Math.max(0, eta - (clock.nowMs - clock.anchorAtMs) / 1_000);
}

function progressPercent(
  job: Job,
  total: number | null,
  downloaded: number | null,
): number | null {
  if (job.state === "completed") return 100;
  if (total !== null && total > 0 && downloaded !== null) {
    return Math.max(0, Math.min(100, (downloaded / total) * 100));
  }
  return job.progress.percent == null
    ? null
    : Math.max(0, Math.min(100, job.progress.percent));
}
