import { useState, type CSSProperties } from "react";
import { Progress } from "@/components/ui/progress";
import { formatBytes, formatEta, formatSpeed } from "@/lib/format";
import type { Job } from "@/lib/types";
import { cn } from "@/lib/cn";
import QueueItemActions from "@/features/queue/QueueItemActions";
import QueueItemDetails from "@/features/queue/QueueItemDetails";
import FragmentProgress from "@/features/queue/FragmentProgress";
import {
  progressColor,
  useLiveJobProgress,
} from "@/features/queue/use-live-job-progress";
import { jobLogs, jobProgress } from "@/stores/jobs";
import { useStore } from "@/stores/store";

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

export function QueueItem({
  job,
  onDownloadAgain,
  onMoveUp,
  onMoveDown,
}: QueueItemProps) {
  const [logVisible, setLogVisible] = useState(false);
  const [detailsVisible, setDetailsVisible] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const currentProgress = useStore(
    jobProgress,
    (progressByJob) => progressByJob.get(job.id) ?? job.progress,
  );
  // New log lines only re-render the row while its log is open.
  const logTail = useStore(jobLogs, (logsByJob) =>
    logVisible ? (logsByJob.get(job.id) ?? job.logTail) : job.logTail,
  );
  const progress = useLiveJobProgress(job, currentProgress);
  const timestampLabel = jobTimeFormatter.format(
    job.finishedAt ?? job.createdAt,
  );
  const recovered =
    job.state === "paused" &&
    job.error?.startsWith("Interrupted before completion");

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3 py-[0.85rem]">
      <div className="flex items-start justify-between gap-4 max-sm:flex-col">
        <div className="min-w-0 flex-1">
          <div
            className={cn(
              "truncate text-left font-semibold leading-6",
              job.state === "completed" && "text-muted",
            )}
            dir="auto"
          >
            {job.spec.title ?? job.spec.url}
          </div>

          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-compact text-muted">
            <span
              className="font-medium"
              style={{ color: progressColor(job.state) }}
            >
              ● {job.state}
            </span>
            {progress.stage === "audio" && (
              <span className="rounded-full bg-accent/12 px-[0.45rem] py-[0.05rem] text-mini font-semibold text-accent">
                audio track
              </span>
            )}
            {progress.processing && (
              <span className="rounded-full bg-accent/12 px-[0.45rem] py-[0.05rem] text-mini font-semibold text-accent">
                merging…
              </span>
            )}
            <span className="text-compact text-muted/82" title={timestampLabel}>
              {job.finishedAt ? "Finished" : "Added"} {timestampLabel}
            </span>
            {progress.percent !== null &&
              (progress.active || job.state === "completed") && (
                <span className="font-semibold tabular-nums text-inherit">
                  {progress.percent.toFixed(progress.percent >= 100 ? 0 : 1)}%
                </span>
              )}
            {progress.fragmentIndex !== null &&
              progress.fragmentCount !== null && (
                <span className="tabular-nums">
                  Fragment {progress.fragmentIndex} / {progress.fragmentCount}
                </span>
              )}
            {progress.active && Boolean(progress.totalBytes) && (
              <span>
                {formatBytes(progress.downloadedBytes)} /{" "}
                {currentProgress.totalBytes ? "" : "~"}
                {formatBytes(progress.totalBytes)}
              </span>
            )}
            {job.state === "running" && progress.speedBps !== null && (
              <span>{formatSpeed(progress.speedBps)}</span>
            )}
            {job.state === "running" && progress.etaSeconds !== null && (
              <span>ETA {formatEta(progress.etaSeconds)}</span>
            )}
            {job.error && (
              <span className={recovered ? "text-warn" : "text-danger"}>
                {job.error}
              </span>
            )}
          </div>
        </div>

        <QueueItemActions
          job={job}
          logVisible={logVisible}
          detailsVisible={detailsVisible}
          onDownloadAgain={onDownloadAgain}
          onMoveUp={onMoveUp}
          onMoveDown={onMoveDown}
          onToggleLog={() => setLogVisible((visible) => !visible)}
          onToggleDetails={() => setDetailsVisible((visible) => !visible)}
          onError={setActionError}
        />
      </div>

      {progress.showBar &&
      progress.fragmentIndex !== null &&
      progress.fragmentCount !== null &&
      !progress.processing ? (
        <div
          style={
            {
              "--progress-color": progressColor(job.state),
            } as CSSProperties
          }
        >
          <FragmentProgress
            count={progress.fragmentCount}
            index={progress.fragmentIndex}
            complete={job.state === "completed"}
            label={`Fragment progress for ${job.spec.title ?? job.spec.url}`}
          />
        </div>
      ) : progress.showBar ? (
        <Progress
          value={progress.indeterminate ? null : progress.percent}
          aria-label={`Progress for ${job.spec.title ?? job.spec.url}`}
          aria-valuetext={
            progress.percent === null
              ? "Progress unavailable"
              : `${progress.percent.toFixed(1)} percent`
          }
          className="h-1 rounded-full bg-hover"
          indicatorClassName={cn(
            "rounded-full bg-[var(--progress-color)]",
            progress.processing &&
              "animate-processing-pulse motion-reduce:animate-none",
            progress.indeterminate &&
              "w-2/5 animate-progress-slide bg-linear-90 from-transparent via-accent to-transparent motion-reduce:w-full motion-reduce:animate-none",
          )}
          style={
            progress.indeterminate
              ? undefined
              : ({
                  "--progress-color": progressColor(job.state),
                } as CSSProperties)
          }
        />
      ) : null}

      {actionError && (
        <p className="m-0 text-compact text-danger" role="alert">
          {actionError}
        </p>
      )}
      {detailsVisible && <QueueItemDetails job={job} />}
      {logVisible && logTail.length > 0 && (
        <pre
          className="m-0 max-h-[180px] overflow-auto rounded-lg bg-[color-mix(in_srgb,#000_78%,var(--panel))] px-3 py-[0.65rem] text-mini text-[#ccc]"
          id={`${job.id}-log`}
        >
          {logTail.slice(-30).join("\n")}
        </pre>
      )}
    </div>
  );
}

export default QueueItem;
