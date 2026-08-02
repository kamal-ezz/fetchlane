import type { ButtonHTMLAttributes } from "react";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Folder,
  Info,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import Icon from "@/components/Icon";
import { api } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { errorMessage } from "@/lib/errors";
import { isTerminal, type Job } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { retryJob } from "@/stores/downloads";
import { removeJob } from "@/stores/jobs";

interface QueueItemActionsProps {
  job: Job;
  logVisible: boolean;
  detailsVisible: boolean;
  onDownloadAgain?: (job: Job) => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onToggleLog(): void;
  onToggleDetails(): void;
  onError(message: string | null): void;
}

function ActionButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-8 text-muted hover:text-accent"
      {...props}
    />
  );
}

export default function QueueItemActions({
  job,
  logVisible,
  detailsVisible,
  onDownloadAgain,
  onMoveUp,
  onMoveDown,
  onToggleLog,
  onToggleDetails,
  onError,
}: QueueItemActionsProps) {
  async function retry(): Promise<void> {
    onError(null);
    try {
      await retryJob(job);
    } catch (error) {
      onError(errorMessage(error));
    }
  }

  async function openFolder(): Promise<void> {
    if (job.outputFile) await api.showInFolder(job.outputFile);
    else if (job.spec.outputDir) await api.openPath(job.spec.outputDir);
  }

  async function play(): Promise<void> {
    if (job.outputFile) await api.openPath(job.outputFile);
  }

  async function copyDiagnostics(): Promise<void> {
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
    <div className="flex flex-wrap justify-end gap-1 max-sm:self-end">
      {job.state === "queued" && onMoveUp && (
        <ActionButton
          onClick={onMoveUp}
          title="Move up"
          aria-label="Move queued job up"
        >
          ↑
        </ActionButton>
      )}
      {job.state === "queued" && onMoveDown && (
        <ActionButton
          onClick={onMoveDown}
          title="Move down"
          aria-label="Move queued job down"
        >
          ↓
        </ActionButton>
      )}

      {job.state === "running" && (
        <>
          <ActionButton
            onClick={() => void api.pause(job.id)}
            title="Pause"
            aria-label="Pause download"
          >
            <Icon icon={Pause} />
          </ActionButton>
          <CancelButton job={job} />
        </>
      )}
      {job.state === "pausing" && (
        <>
          <ActionButton disabled title="Pausing" aria-label="Pausing download">
            <Icon icon={Pause} />
          </ActionButton>
          <CancelButton job={job} />
        </>
      )}
      {job.state === "paused" && (
        <>
          <ActionButton
            onClick={() => void api.resume(job.id)}
            title="Resume"
            aria-label="Resume download"
          >
            <Icon icon={Play} />
          </ActionButton>
          <CancelButton job={job} />
        </>
      )}
      {job.state === "queued" && (
        <ActionButton
          onClick={() => void api.cancel(job.id)}
          title="Remove from queue"
          aria-label="Remove from queue"
        >
          <Icon icon={X} />
        </ActionButton>
      )}
      {isTerminal(job.state) && (
        <>
          {(job.state === "failed" || job.state === "cancelled") && (
            <ActionButton
              onClick={() => void retry()}
              title="Retry"
              aria-label="Retry download"
            >
              <Icon icon={RotateCcw} />
            </ActionButton>
          )}
          {onDownloadAgain && (
            <ActionButton
              onClick={() => onDownloadAgain(job)}
              title="Download again with options"
              aria-label="Download again with options"
            >
              <Icon icon={Plus} />
            </ActionButton>
          )}
          {job.state === "completed" && job.outputFile && (
            <ActionButton
              onClick={() => void play()}
              title="Play"
              aria-label="Play downloaded file"
            >
              <Icon icon={Play} />
            </ActionButton>
          )}
          {(job.outputFile || job.spec.outputDir) && (
            <ActionButton
              onClick={() => void openFolder()}
              title="Show in folder"
              aria-label="Show download in folder"
            >
              <Icon icon={Folder} />
            </ActionButton>
          )}
          {job.state === "failed" && job.logTail.length > 0 && (
            <ActionButton
              onClick={() => void copyDiagnostics()}
              title="Copy diagnostics"
              aria-label="Copy diagnostics"
            >
              <Icon icon={Copy} />
            </ActionButton>
          )}
          <ActionButton
            onClick={() => void removeJob(job.id)}
            title="Remove"
            aria-label="Remove from history"
          >
            <Icon icon={Trash2} />
          </ActionButton>
        </>
      )}

      <ActionButton
        onClick={onToggleDetails}
        title="Job details"
        aria-label={detailsVisible ? "Hide job details" : "Show job details"}
        aria-expanded={detailsVisible}
        aria-controls={`${job.id}-details`}
      >
        <Icon icon={Info} />
      </ActionButton>
      <ActionButton
        onClick={onToggleLog}
        title="Log"
        aria-label={logVisible ? "Hide download log" : "Show download log"}
        aria-expanded={logVisible}
        aria-controls={`${job.id}-log`}
      >
        <Icon icon={logVisible ? ChevronDown : ChevronRight} />
      </ActionButton>
    </div>
  );
}

function CancelButton({ job }: { job: Job }) {
  return (
    <ActionButton
      onClick={() => void api.cancel(job.id)}
      title="Cancel"
      aria-label="Cancel download"
    >
      <Icon icon={X} />
    </ActionButton>
  );
}
