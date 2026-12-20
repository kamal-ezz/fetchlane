import { recoveryAction } from "@/lib/recovery";
import { redactDiagnostics } from "@shared/diagnostics";
import { Menu } from "@base-ui/react/menu";
import type { ButtonHTMLAttributes } from "react";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  Folder,
  Info,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { actionProblem } from "@/lib/errors";
import { isTerminal, type Job } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { removeJob } from "@/stores/jobs";

const menuItemClass =
  "flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-compact outline-none data-[highlighted]:bg-hover data-[highlighted]:text-text";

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
  async function runAction(action: () => Promise<unknown>): Promise<void> {
    onError(null);
    const problem = await actionProblem(action);
    if (problem) onError(problem);
  }

  async function showOutput() {
    if (job.outputFile) {
      await api.showInFolder(job.outputFile);
      return;
    }
    if (job.spec.outputDir) return api.openFolder(job.spec.outputDir);
  }

  const refresh =
    job.state === "failed" &&
    Boolean(
      job.spec.referer || /retry to refresh its link/i.test(job.error ?? ""),
    );
  const retry = () => runAction(() => api.retry(job.id));
  const openLog = () => runAction(() => api.openJobLog(job.id));
  const play = () => runAction(() => api.openJobOutput(job.id));
  const openFolder = () => runAction(showOutput);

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
    await copyText(redactDiagnostics(details));
  }

  const activeControl = {
    running: { label: "Pause", icon: Pause, action: () => api.pause(job.id) },
    pausing: { label: "Pausing", icon: Pause, action: undefined },
    paused: { label: "Resume", icon: Play, action: () => api.resume(job.id) },
  };
  const control =
    job.state === "running" || job.state === "pausing" || job.state === "paused"
      ? activeControl[job.state]
      : undefined;

  return (
    <div className="flex shrink-0 flex-wrap justify-end gap-1 max-sm:self-end">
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

      {control && (
        <ActionButton
          onClick={control.action}
          disabled={!control.action}
          title={control.label}
          aria-label={`${control.label} download`}
        >
          <control.icon size={16} strokeWidth={1.8} aria-hidden="true" />
        </ActionButton>
      )}
      {(control || job.state === "queued") && (
        <ActionButton
          onClick={() => void api.cancel(job.id)}
          title={control ? "Cancel" : "Remove from queue"}
          aria-label={control ? "Cancel download" : "Remove from queue"}
        >
          <X size={16} strokeWidth={1.8} aria-hidden="true" />
        </ActionButton>
      )}
      {job.state === "failed" && onDownloadAgain && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => onDownloadAgain(job)}
        >
          {recoveryAction(job).label}
        </Button>
      )}
      {job.spec.url &&
        (job.state === "failed" || job.state === "cancelled") && (
          <Button
            variant="accent"
            size="sm"
            onClick={() => void retry()}
            aria-label={
              refresh ? "Refresh link and retry download" : "Retry download"
            }
          >
            <RotateCcw size={14} strokeWidth={1.8} aria-hidden="true" />
            {refresh ? "Refresh link" : "Retry"}
          </Button>
        )}
      {job.state === "completed" && job.outputFile && (
        <ActionButton
          onClick={() => void play()}
          title="Play"
          aria-label="Play downloaded file"
        >
          <Play size={16} strokeWidth={1.8} aria-hidden="true" />
        </ActionButton>
      )}
      {job.state === "completed" && (job.outputFile || job.spec.outputDir) && (
        <ActionButton
          onClick={() => void openFolder()}
          title="Show in folder"
          aria-label="Show download in folder"
        >
          <Folder size={16} strokeWidth={1.8} aria-hidden="true" />
        </ActionButton>
      )}
      <Menu.Root>
        <Menu.Trigger
          render={
            <Button
              variant="ghost"
              size="icon"
              className="size-8 text-muted hover:text-accent"
            />
          }
          aria-label="More download actions"
          title="More actions"
        >
          <MoreHorizontal size={18} strokeWidth={1.8} aria-hidden="true" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner align="end" sideOffset={6} className="z-[60]">
            <Menu.Popup className="min-w-52 rounded-lg border border-panel-edge bg-panel p-1 text-text shadow-lg outline-none">
              <Menu.Item className={menuItemClass} onClick={onToggleDetails}>
                <Info size={16} strokeWidth={1.8} aria-hidden="true" />
                {detailsVisible ? "Hide job details" : "Show job details"}
              </Menu.Item>
              {isTerminal(job.state) && (
                <>
                  {onDownloadAgain && (
                    <Menu.Item
                      className={menuItemClass}
                      onClick={() => onDownloadAgain(job)}
                    >
                      <Plus size={16} strokeWidth={1.8} aria-hidden="true" />
                      Download again with options
                    </Menu.Item>
                  )}
                  {job.state !== "completed" &&
                    (job.outputFile || job.spec.outputDir) && (
                      <Menu.Item
                        className={menuItemClass}
                        onClick={() => void openFolder()}
                        aria-label="Show download in folder"
                      >
                        <Folder
                          size={16}
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                        Show in folder
                      </Menu.Item>
                    )}
                  <Menu.Item
                    className={menuItemClass}
                    onClick={() => void openLog()}
                    aria-label="Open download log"
                  >
                    <FileText size={16} strokeWidth={1.8} aria-hidden="true" />
                    Open log file
                  </Menu.Item>
                  {job.state === "failed" && job.logTail.length > 0 && (
                    <Menu.Item
                      className={menuItemClass}
                      onClick={() => void copyDiagnostics()}
                    >
                      <Copy size={16} strokeWidth={1.8} aria-hidden="true" />
                      Copy diagnostics
                    </Menu.Item>
                  )}
                  <Menu.Separator className="my-1 h-px bg-border/60" />
                  <Menu.Item
                    className={`${menuItemClass} text-danger data-[highlighted]:text-danger`}
                    onClick={() => void runAction(() => removeJob(job.id))}
                  >
                    <Trash2 size={16} strokeWidth={1.8} aria-hidden="true" />
                    Remove from history
                  </Menu.Item>
                </>
              )}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>

      <ActionButton
        onClick={onToggleLog}
        title="Log"
        aria-label={logVisible ? "Hide download log" : "Show download log"}
        aria-expanded={logVisible}
        aria-controls={`${job.id}-log`}
      >
        {logVisible ? (
          <ChevronDown size={16} strokeWidth={1.8} aria-hidden="true" />
        ) : (
          <ChevronRight size={16} strokeWidth={1.8} aria-hidden="true" />
        )}
      </ActionButton>
    </div>
  );
}
