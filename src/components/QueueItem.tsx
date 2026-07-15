import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { formatBytes, formatEta, formatSpeed } from "../lib/format";
import { removeJob, retryJob } from "../lib/stores";
import type { Job, JobState } from "../lib/types";
import "./QueueItem.css";

export interface QueueItemProps {
  job: Job;
}

const stateColor: Record<JobState, string> = {
  queued: "var(--muted)",
  running: "var(--accent)",
  pausing: "var(--warn)",
  paused: "var(--warn)",
  completed: "var(--ok)",
  failed: "var(--danger)",
  cancelled: "var(--muted)",
};

interface ProgressClock {
  nowMs: number;
  anchorAtMs: number;
  lastProgressAtMs: number;
}

export function QueueItem({ job }: QueueItemProps) {
  const [showLog, setShowLog] = useState(false);
  const [clock, setClock] = useState<ProgressClock>(() => {
    const now = Date.now();
    return { nowMs: now, anchorAtMs: now, lastProgressAtMs: now };
  });

  const {
    downloadedBytes,
    totalBytes,
    totalBytesEstimate,
    speedBps,
    etaSeconds,
  } = job.progress;

  // Every backend progress/state update starts a fresh interpolation window. Updating
  // now and the anchor together prevents a stale clock from projecting backward.
  useEffect(() => {
    const tickAt = Date.now();
    setClock((previous) => ({
      nowMs: tickAt,
      anchorAtMs: tickAt,
      lastProgressAtMs:
        job.state === "running" ? tickAt : previous.lastProgressAtMs,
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

  const isActive =
    job.state === "running" ||
    job.state === "pausing" ||
    job.state === "paused";
  const displayTotalBytes = totalBytes ?? totalBytesEstimate;

  let liveSpeedBps = speedBps;
  if (job.state === "running" && speedBps != null) {
    const idleMs = clock.nowMs - clock.lastProgressAtMs;
    if (idleMs >= 6000) {
      liveSpeedBps = 0;
    } else if (idleMs > 1500) {
      const decay = 1 - (idleMs - 1500) / 4500;
      liveSpeedBps = Math.max(0, speedBps * decay);
    }
  }

  let liveDownloadedBytes = downloadedBytes;
  if (
    job.state === "running" &&
    downloadedBytes != null &&
    liveSpeedBps
  ) {
    const projected =
      downloadedBytes +
      ((clock.nowMs - clock.anchorAtMs) / 1000) * liveSpeedBps;
    liveDownloadedBytes =
      displayTotalBytes != null
        ? Math.max(0, Math.min(displayTotalBytes, projected))
        : Math.max(downloadedBytes, projected);
  }

  let liveEtaSeconds = etaSeconds;
  if (
    job.state === "running" &&
    displayTotalBytes != null &&
    liveDownloadedBytes != null &&
    liveSpeedBps &&
    liveSpeedBps > 0
  ) {
    liveEtaSeconds = Math.max(
      0,
      (displayTotalBytes - liveDownloadedBytes) / liveSpeedBps,
    );
  } else if (job.state === "running" && etaSeconds != null) {
    liveEtaSeconds = Math.max(
      0,
      etaSeconds - (clock.nowMs - clock.anchorAtMs) / 1000,
    );
  }

  let percent: number | null;
  if (job.state === "completed") {
    percent = 100;
  } else if (displayTotalBytes != null && liveDownloadedBytes != null) {
    percent = Math.max(
      0,
      Math.min(100, (liveDownloadedBytes / displayTotalBytes) * 100),
    );
  } else {
    percent =
      job.progress.percent == null
        ? null
        : Math.max(0, Math.min(100, job.progress.percent));
  }

  const showBar =
    isActive || job.state === "completed" || job.state === "queued";
  const isIndeterminate = job.state === "running" && percent == null;

  async function pause() {
    await api.pause(job.id);
  }

  async function resume() {
    await api.resume(job.id);
  }

  async function cancel() {
    await api.cancel(job.id);
  }

  async function remove() {
    await removeJob(job.id);
  }

  async function retry() {
    await retryJob(job);
  }

  async function play() {
    if (job.outputFile) await api.openPath(job.outputFile);
  }

  async function openFolder() {
    if (job.outputFile) {
      await api.showInFolder(job.outputFile);
    } else if (job.spec.outputDir) {
      await api.openPath(job.spec.outputDir);
    }
  }

  return (
    <div
      className={`queue-item-root${job.state === "completed" ? " done" : ""}`}
    >
      <div className="row">
        <div className="title-col">
          <div className="title">{job.spec.title ?? job.spec.url}</div>
          <div className="meta">
            <span className="state" style={{ color: stateColor[job.state] }}>
              ● {job.state}
            </span>
            {percent != null &&
              (isActive || job.state === "completed") && (
                <span className="pct">
                  {percent.toFixed(percent >= 100 ? 0 : 1)}%
                </span>
              )}
            {isActive && Boolean(displayTotalBytes) && (
              <span>
                {formatBytes(liveDownloadedBytes)} / {totalBytes ? "" : "~"}
                {formatBytes(displayTotalBytes)}
              </span>
            )}
            {job.state === "running" && liveSpeedBps != null && (
              <span>{formatSpeed(liveSpeedBps)}</span>
            )}
            {job.state === "running" && liveEtaSeconds != null && (
              <span>ETA {formatEta(liveEtaSeconds)}</span>
            )}
            {job.error && <span className="err">{job.error}</span>}
          </div>
        </div>

        <div className="actions">
          {job.state === "running" ? (
            <>
              <button onClick={() => void pause()} title="Pause">
                ⏸
              </button>
              <button onClick={() => void cancel()} title="Cancel">
                ✕
              </button>
            </>
          ) : job.state === "pausing" ? (
            <>
              <button disabled title="Pausing">
                ⏸
              </button>
              <button onClick={() => void cancel()} title="Cancel">
                ✕
              </button>
            </>
          ) : job.state === "paused" ? (
            <>
              <button onClick={() => void resume()} title="Resume">
                ▶
              </button>
              <button onClick={() => void cancel()} title="Cancel">
                ✕
              </button>
            </>
          ) : job.state === "queued" ? (
            <button onClick={() => void cancel()} title="Remove from queue">
              ✕
            </button>
          ) : (
            <>
              {(job.state === "failed" || job.state === "cancelled") && (
                <button onClick={() => void retry()} title="Retry">
                  ↻
                </button>
              )}
              {job.state === "completed" && job.outputFile && (
                <button onClick={() => void play()} title="Play">
                  ▶
                </button>
              )}
              {(job.outputFile || job.spec.outputDir) && (
                <button onClick={() => void openFolder()} title="Show in folder">
                  📂
                </button>
              )}
              <button onClick={() => void remove()} title="Remove">
                🗑
              </button>
            </>
          )}
          <button
            className="log-toggle"
            onClick={() => setShowLog((visible) => !visible)}
            title="Log"
          >
            {showLog ? "▾" : "▸"}
          </button>
        </div>
      </div>

      {showBar && (
        <div
          className={`bar${isIndeterminate ? " indeterminate" : ""}`}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
        >
          <div
            className="fill"
            style={{
              width: isIndeterminate ? "100%" : `${percent ?? 0}%`,
              background: stateColor[job.state],
            }}
          />
        </div>
      )}

      {showLog && job.logTail.length > 0 && (
        <pre className="log">{job.logTail.slice(-30).join("\n")}</pre>
      )}
    </div>
  );
}

export default QueueItem;
