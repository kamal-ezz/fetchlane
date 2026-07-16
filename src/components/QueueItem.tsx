import { useEffect, useState } from "react";
import { api } from "../lib/api";
import Icon from "./Icon";
import { formatBytes, formatEta, formatSpeed } from "../lib/format";
import { removeJob, retryJob } from "../lib/stores";
import type { Job, JobState } from "../lib/types";
import "./QueueItem.css";

export interface QueueItemProps {
  job: Job;
  onDownloadAgain?: (job: Job) => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
}

const jobTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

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

export function QueueItem({
  job,
  onDownloadAgain,
  onMoveUp,
  onMoveDown,
}: QueueItemProps) {
  const [showLog, setShowLog] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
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
  const stage = job.state === "running" ? (job.progress.stage ?? null) : null;
  const isProcessing = stage === "processing";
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
  const isRecovered =
    job.state === "paused" &&
    job.error?.startsWith("Interrupted before completion");
  const timestamp = job.finishedAt ?? job.createdAt;
  const timestampLabel = jobTimeFormatter.format(timestamp);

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
    setActionError(null);
    try {
      await retryJob(job);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    }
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

  async function copyDiagnostics() {
    const details = [
      `Fetchlane job: ${job.id}`,
      `State: ${job.state}`,
      `URL: ${job.spec.url}`,
      job.error ? `Error: ${job.error}` : null,
      "",
      ...job.logTail.slice(-50),
    ]
      .filter((line): line is string => line !== null)
      .join("\n");
    await api.clipboardWriteText(details);
  }

  return (
    <div
      className={`queue-item-root${job.state === "completed" ? " done" : ""}`}
    >
      <div className="row">
        <div className="title-col">
          <div className="title" dir="auto">{job.spec.title ?? job.spec.url}</div>
          <div className="meta">
            <span className="state" style={{ color: stateColor[job.state] }}>
              ● {job.state}
            </span>
            {stage === "audio" && <span className="stage">audio track</span>}
            {isProcessing && <span className="stage">merging…</span>}
            <span className="history-time" title={timestampLabel}>
              {job.finishedAt ? "Finished" : "Added"} {timestampLabel}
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
            {job.error && (
              <span className={isRecovered ? "notice" : "err"}>{job.error}</span>
            )}
          </div>
        </div>

        <div className="actions">
          {job.state === "queued" && onMoveUp && (
            <button onClick={onMoveUp} title="Move up" aria-label="Move queued job up">
              ↑
            </button>
          )}
          {job.state === "queued" && onMoveDown && (
            <button onClick={onMoveDown} title="Move down" aria-label="Move queued job down">
              ↓
            </button>
          )}
          {job.state === "running" ? (
            <>
              <button onClick={() => void pause()} title="Pause" aria-label="Pause download">
                <Icon name="pause" />
              </button>
              <button onClick={() => void cancel()} title="Cancel" aria-label="Cancel download">
                <Icon name="close" />
              </button>
            </>
          ) : job.state === "pausing" ? (
            <>
              <button disabled title="Pausing" aria-label="Pausing download">
                <Icon name="pause" />
              </button>
              <button onClick={() => void cancel()} title="Cancel" aria-label="Cancel download">
                <Icon name="close" />
              </button>
            </>
          ) : job.state === "paused" ? (
            <>
              <button onClick={() => void resume()} title="Resume" aria-label="Resume download">
                <Icon name="play" />
              </button>
              <button onClick={() => void cancel()} title="Cancel" aria-label="Cancel download">
                <Icon name="close" />
              </button>
            </>
          ) : job.state === "queued" ? (
            <button onClick={() => void cancel()} title="Remove from queue" aria-label="Remove from queue">
              <Icon name="close" />
            </button>
          ) : (
            <>
              {(job.state === "failed" || job.state === "cancelled") && (
                <button onClick={() => void retry()} title="Retry" aria-label="Retry download">
                  <Icon name="retry" />
                </button>
              )}
              {onDownloadAgain && (
                <button
                  onClick={() => onDownloadAgain(job)}
                  title="Download again with options"
                  aria-label="Download again with options"
                >
                  <Icon name="plus" />
                </button>
              )}
              {job.state === "completed" && job.outputFile && (
                <button onClick={() => void play()} title="Play" aria-label="Play downloaded file">
                  <Icon name="play" />
                </button>
              )}
              {(job.outputFile || job.spec.outputDir) && (
                <button onClick={() => void openFolder()} title="Show in folder" aria-label="Show download in folder">
                  <Icon name="folder" />
                </button>
              )}
              {job.state === "failed" && job.logTail.length > 0 && (
                <button
                  onClick={() => void copyDiagnostics()}
                  title="Copy diagnostics"
                  aria-label="Copy diagnostics"
                >
                  <Icon name="copy" />
                </button>
              )}
              <button onClick={() => void remove()} title="Remove" aria-label="Remove from history">
                <Icon name="trash" />
              </button>
            </>
          )}
          <button
            onClick={() => setShowDetails((visible) => !visible)}
            title="Job details"
            aria-label={showDetails ? "Hide job details" : "Show job details"}
            aria-expanded={showDetails}
            aria-controls={`${job.id}-details`}
          >
            <Icon name="info" />
          </button>
          <button
            className="log-toggle"
            onClick={() => setShowLog((visible) => !visible)}
            title="Log"
            aria-label={showLog ? "Hide download log" : "Show download log"}
            aria-expanded={showLog}
            aria-controls={`${job.id}-log`}
          >
            <Icon name={showLog ? "chevron-down" : "chevron-right"} />
          </button>
        </div>
      </div>

      {showBar && (
        <div
          className={`bar${isIndeterminate ? " indeterminate" : ""}${isProcessing ? " processing" : ""}`}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
          aria-label={`Progress for ${job.spec.title ?? job.spec.url}`}
          aria-valuetext={
            percent == null ? "Progress unavailable" : `${percent.toFixed(1)} percent`
          }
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

      {actionError && (
        <p className="action-error" role="alert">{actionError}</p>
      )}

      {showDetails && (
        <dl className="job-recipe" id={`${job.id}-details`}>
          <div><dt>Source</dt><dd title={job.spec.url}>{job.spec.url}</dd></div>
          <div><dt>Preset</dt><dd>{job.spec.presetId ?? "Custom"}</dd></div>
          <div><dt>Format</dt><dd><code>{job.spec.format ?? "Automatic"}</code></dd></div>
          <div><dt>Output</dt><dd title={job.spec.outputDir}>{job.spec.outputDir}</dd></div>
          {job.spec.collection && (
            <div>
              <dt>Collection</dt>
              <dd>
                {job.spec.collection.title ?? "Playlist"} · {job.spec.collection.index}/{job.spec.collection.total}
              </dd>
            </div>
          )}
          {job.spec.networkOptions && (
            <div>
              <dt>Network</dt>
              <dd>
                {job.spec.networkOptions.rateLimit || "Unlimited"} · {job.spec.networkOptions.retries ?? "default"} retries · {job.spec.networkOptions.concurrentFragments ?? "default"} fragments
              </dd>
            </div>
          )}
        </dl>
      )}

      {showLog && job.logTail.length > 0 && (
        <pre className="log" id={`${job.id}-log`}>{job.logTail.slice(-30).join("\n")}</pre>
      )}
    </div>
  );
}

export default QueueItem;
