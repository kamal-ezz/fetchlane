import { useEffect, useState, type CSSProperties } from "react";
import { api } from "@/lib/api";
import Icon from "@/components/Icon";
import { errorMessage, formatBytes, formatEta, formatSpeed } from "@/lib/format";
import { removeJob, retryJob } from "@/lib/stores";
import { copyText } from "@/lib/clipboard";
import { Progress } from "@/components/ui/progress";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import type { Job, JobState } from "@/lib/types";

/** The action row holds ~15 icon buttons that differ only in their icon, so
    they're styled from the container rather than repeated on each button. */
const ACTIONS =
  "[&>button]:inline-flex [&>button]:size-8 [&>button]:cursor-pointer [&>button]:items-center " +
  "[&>button]:justify-center [&>button]:rounded-md [&>button]:text-muted " +
  "[&>button:hover]:bg-hover [&>button:hover]:text-accent";
const STAGE =
  "rounded-full bg-accent/12 px-[0.45rem] py-[0.05rem] text-[0.75rem] font-semibold text-accent";
/** Definition list of job settings; the term/value pairs are styled from here
    so each of the six rows stays a plain <dt>/<dd>. */
const RECIPE =
  "m-0 grid grid-cols-2 gap-x-4 gap-y-[0.55rem] max-sm:grid-cols-1 " +
  "[&>div]:min-w-0 " +
  "[&_dt]:mb-[0.15rem] [&_dt]:text-[0.68rem] [&_dt]:font-bold [&_dt]:tracking-[0.06em] [&_dt]:text-muted [&_dt]:uppercase " +
  "[&_dd]:m-0 [&_dd]:truncate [&_dd]:text-[0.78rem]";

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
      setActionError(errorMessage(error));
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
    await copyText(details);
  }

  return (
    <div className="flex flex-col gap-[0.55rem] border-b border-border py-[0.85rem]">
      <div className="flex items-start justify-between gap-4 max-sm:flex-col">
        <div className="min-w-0 flex-1">
          <div
            className={cn(
              "truncate font-semibold",
              job.state === "completed" && "text-muted",
            )}
            dir="auto"
          >
            {job.spec.title ?? job.spec.url}
          </div>
          <div className="mt-[0.2rem] flex flex-wrap gap-3 text-[0.85rem] text-muted">
            <span className="font-medium" style={{ color: stateColor[job.state] }}>
              ● {job.state}
            </span>
            {stage === "audio" && <span className={STAGE}>audio track</span>}
            {isProcessing && <span className={STAGE}>merging…</span>}
            <span className="text-[0.78rem] text-muted/82" title={timestampLabel}>
              {job.finishedAt ? "Finished" : "Added"} {timestampLabel}
            </span>
            {percent != null &&
              (isActive || job.state === "completed") && (
                <span className="font-semibold tabular-nums text-inherit">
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
              <span className={isRecovered ? "text-warn" : "text-danger"}>
                {job.error}
              </span>
            )}
          </div>
        </div>

        <div className={cn("flex flex-wrap justify-end gap-1 max-sm:self-end", ACTIONS)}>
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
        <Progress
          value={isIndeterminate ? null : percent}
          aria-label={`Progress for ${job.spec.title ?? job.spec.url}`}
          aria-valuetext={
            percent == null ? "Progress unavailable" : `${percent.toFixed(1)} percent`
          }
          className={cn(
            "h-1 rounded-full bg-hover [&_[data-slot=progress-indicator]]:rounded-full [&_[data-slot=progress-indicator]]:bg-[var(--progress-color)]",
            isProcessing && "[&_[data-slot=progress-indicator]]:animate-processing-pulse motion-reduce:[&_[data-slot=progress-indicator]]:animate-none",
            isIndeterminate && "[&_[data-slot=progress-indicator]]:w-2/5 [&_[data-slot=progress-indicator]]:animate-progress-slide [&_[data-slot=progress-indicator]]:bg-linear-90 [&_[data-slot=progress-indicator]]:from-transparent [&_[data-slot=progress-indicator]]:via-accent [&_[data-slot=progress-indicator]]:to-transparent motion-reduce:[&_[data-slot=progress-indicator]]:w-full motion-reduce:[&_[data-slot=progress-indicator]]:animate-none",
          )}
          style={
            isIndeterminate
              ? undefined
              : ({ "--progress-color": stateColor[job.state] } as CSSProperties)
          }
        />
      )}

      {actionError && (
        <p className="m-0 text-[0.8rem] text-danger" role="alert">{actionError}</p>
      )}

      {showDetails && (
        <Card className="bg-input/70">
          <CardContent className="p-[0.8rem]">
            <dl className={RECIPE} id={`${job.id}-details`}>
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
          </CardContent>
        </Card>
      )}

      {showLog && job.logTail.length > 0 && (
        <pre
          className="m-0 max-h-[180px] overflow-auto rounded-lg bg-[color-mix(in_srgb,#000_78%,var(--panel))] px-3 py-[0.65rem] text-[0.75rem] text-[#ccc]"
          id={`${job.id}-log`}
        >
          {job.logTail.slice(-30).join("\n")}
        </pre>
      )}
    </div>
  );
}

export default QueueItem;
