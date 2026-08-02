import { Fragment, useMemo, useState } from "react";
import QueueItem from "@/features/queue/QueueItem";
import SettingsModal from "@/features/settings/SettingsModal";
import BatchImportModal from "@/features/downloads/BatchImportModal";
import JobOptionsModal from "@/features/downloads/JobOptionsModal";
import DuplicateDownloadDialog from "@/features/downloads/DuplicateDownloadDialog";
import AppHeader from "@/components/AppHeader";
import DownloadView from "@/features/downloads/DownloadView";
import QueueView from "@/features/queue/QueueView";
import HistoryView from "@/features/history/HistoryView";
import JobTable from "@/features/queue/JobTable";
import { TableCell, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { api } from "@/lib/api";
import { clearTerminalHistory, historyRevision, jobs } from "@/stores/jobs";
import { useStore } from "@/stores/store";
import { errorMessage } from "@/lib/format";
import type { Job } from "@/lib/types";
import { cn } from "@/lib/cn";
import { useDesktopWindow } from "@/app/use-desktop-window";
import PrimaryNavigation, { type AppView } from "@/app/PrimaryNavigation";
import {
  HistoryToolbar,
  QueueToolbar,
  WorkspaceSearch,
} from "@/app/WorkspaceToolbar";
import { useQueueReorder } from "@/app/use-queue-reorder";
import {
  activeJobs as selectActiveJobs,
  countJobs,
  filterJobs,
  historyDayKey,
  historyDayLabel,
  historyJobs as selectHistoryJobs,
  orderJobs,
  queuedJobIds,
  type HistoryFilter,
  type QueueFilter,
} from "@/app/job-workspace-model";

const VIEW_KEY = "fetchlane-view";

function EmptyWorkspace({
  view,
  hasHistory,
  hasActive,
  onShowDownload,
}: {
  view: AppView;
  hasHistory: boolean;
  hasActive: boolean;
  onShowDownload: () => void;
}) {
  if (view === "history") {
    return hasHistory
      ? "No history matches these filters."
      : "Finished downloads will appear here.";
  }
  if (hasActive) return "No downloads match these filters.";
  return (
    <>
      No active downloads. Switch to{" "}
      <Button
        variant="link"
        className="h-auto p-0 text-accent underline"
        onClick={onShowDownload}
      >
        Download
      </Button>{" "}
      to add one.
    </>
  );
}

export default function App() {
  const jobMap = useStore(jobs);
  const historyGeneration = useStore(historyRevision);
  const { isMaximized, platform, startupError } = useDesktopWindow();
  const [showSettings, setShowSettings] = useState(false);
  const [showBatchImport, setShowBatchImport] = useState(false);
  const [optionsJob, setOptionsJob] = useState<Job | null>(null);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("all");
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [queueQuery, setQueueQuery] = useState("");
  const [queueActionError, setQueueActionError] = useState<string | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [view, setViewState] = useState<AppView>(() => {
    const storedView = localStorage.getItem(VIEW_KEY);
    return storedView === "download" || storedView === "queue" || storedView === "history"
      ? storedView
      : "download";
  });

  function setView(next: AppView) {
    setViewState(next);
    setQueueActionError(null);
    localStorage.setItem(VIEW_KEY, next);
  }

  const ordered = useMemo(() => orderJobs(jobMap), [jobMap]);
  const activeJobs = useMemo(() => selectActiveJobs(ordered), [ordered]);
  const historyJobs = useMemo(
    () => selectHistoryJobs(jobs.getSnapshot()),
    [historyGeneration],
  );
  const filtered = useMemo(
    () =>
      filterJobs({
        view,
        active: activeJobs,
        history: historyJobs,
        queueFilter,
        historyFilter,
        query: queueQuery,
      }),
    [activeJobs, historyFilter, historyJobs, queueFilter, queueQuery, view],
  );
  const counts = useMemo(
    () => countJobs(activeJobs, historyJobs),
    [activeJobs, historyJobs],
  );
  const queuedIds = useMemo(() => queuedJobIds(activeJobs), [activeJobs]);
  const reorder = useQueueReorder(queuedIds, jobMap, setQueueActionError);

  async function clearHistory() {
    setConfirmClearHistory(false);
    setQueueActionError(null);
    try {
      await clearTerminalHistory();
    } catch (error) {
      setQueueActionError(errorMessage(error));
    }
  }

  async function pauseAll() {
    setQueueActionError(null);
    try {
      await api.pauseAll();
    } catch (error) {
      setQueueActionError(errorMessage(error));
    }
  }

  async function resumePaused() {
    setQueueActionError(null);
    try {
      await Promise.all(
        activeJobs
          .filter((job) => job.state === "paused")
          .map((job) => api.resume(job.id)),
      );
    } catch (error) {
      setQueueActionError(errorMessage(error));
    }
  }

  const JobWorkspace = view === "queue" ? QueueView : HistoryView;

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <AppHeader
        platform={platform}
        isMaximized={isMaximized}
        onOpenSettings={() => setShowSettings(true)}
      />

      <PrimaryNavigation
        view={view}
        activeCount={counts.active}
        historyCount={counts.done}
        onChange={setView}
      />

      <main className="mx-auto min-h-0 w-full max-w-[900px] flex-1 overflow-y-auto p-5">
        {startupError && (
          <Alert variant="danger" layout="split" className="mb-4">
            <div className="grid min-w-0 gap-[0.2rem]">
              <AlertTitle>Fetchlane could not finish starting.</AlertTitle>
              <AlertDescription>{startupError}</AlertDescription>
            </div>
            <Button
              variant="outline"
              className="flex-none border-danger text-danger"
              type="button"
              onClick={() => window.location.reload()}
            >
              Reload app
            </Button>
          </Alert>
        )}
        {view === "download" ? (
          <DownloadView
            activeDownloadCount={counts.active}
            onOpenBatchImport={() => setShowBatchImport(true)}
            onShowQueue={() => setView("queue")}
          />
        ) : (
          <JobWorkspace>
            {view === "queue" ? (
              <QueueToolbar
                filter={queueFilter}
                counts={counts}
                onFilterChange={setQueueFilter}
                onPauseAll={() => void pauseAll()}
                onResumePaused={() => void resumePaused()}
              />
            ) : (
              <HistoryToolbar
                filter={historyFilter}
                counts={counts}
                onFilterChange={setHistoryFilter}
                onClearHistory={() => setConfirmClearHistory(true)}
              />
            )}
            {(view === "queue" ? activeJobs.length : historyJobs.length) > 0 && (
              <WorkspaceSearch
                value={queueQuery}
                isHistory={view === "history"}
                onChange={setQueueQuery}
              />
            )}
            {view === "queue" && counts.queued > 1 && (
              <p className="mt-[-0.25rem] mb-[0.7rem] text-[0.75rem] text-muted">
                Drag queued downloads to reorder them, or use their move
                buttons.
              </p>
            )}
            <p className="sr-only" aria-live="polite" aria-atomic="true">
              {reorder.announcement}
            </p>
            {queueActionError && (
              <Alert variant="danger" className="my-3">
                <AlertDescription className="text-danger">
                  {queueActionError}
                </AlertDescription>
              </Alert>
            )}
            {view === "queue" && counts.recovered > 0 && (
              <Alert variant="warn" layout="split" role="status" className="my-3">
                <div className="grid min-w-0 gap-[0.2rem]">
                  <AlertTitle>
                    {counts.recovered} interrupted download
                    {counts.recovered === 1 ? "" : "s"} recovered
                  </AlertTitle>
                  <AlertDescription className="truncate">
                    Partial files are preserved and yt-dlp will continue them
                    when resumed.
                  </AlertDescription>
                </div>
                <Button
                  variant="outline"
                  size="toolbar"
                  className="flex-none border-edge-warn font-[650]"
                  onClick={() => void resumePaused()}
                >
                  Resume recovered
                </Button>
              </Alert>
            )}
            {filtered.length === 0 ? (
              <div className="px-4 py-12 text-center text-muted">
                <EmptyWorkspace
                  view={view}
                  hasHistory={historyJobs.length > 0}
                  hasActive={activeJobs.length > 0}
                  onShowDownload={() => setView("download")}
                />
              </div>
            ) : (
              <JobTable
                jobs={filtered}
                paginationKey={`${view}:${queueFilter}:${historyFilter}:${queueQuery}`}
                renderRow={(job, index, firstOnPage) => {
                  const canDrag =
                    view === "queue" &&
                    job.state === "queued" &&
                    job.queuePosition !== null;
                  const showDay =
                    view === "history" &&
                    (firstOnPage ||
                      historyDayKey(filtered[index - 1]) !==
                        historyDayKey(job));
                  return (
                    <Fragment key={job.id}>
                      {showDay && (
                        <TableRow className="hover:!bg-transparent">
                          <TableCell><h3 className="sticky top-0 z-1 m-0 border-b border-border py-[0.55rem] text-[0.72rem] tracking-[0.08em] text-muted uppercase backdrop-blur-[8px] bg-[color-mix(in_srgb,var(--bg)_94%,transparent)]">{historyDayLabel(job)}</h3></TableCell>
                        </TableRow>
                      )}
                      <TableRow
                        className={cn(
                          "min-w-0",
                          canDrag && "cursor-grab hover:bg-accent/4 active:cursor-grabbing",
                          reorder.draggingJobId === job.id && "opacity-45",
                        )}
                        draggable={canDrag}
                        onDragStart={(event) => {
                          if (!canDrag) return;
                          event.dataTransfer.effectAllowed = "move";
                          reorder.startDrag(job.id);
                        }}
                        onDragOver={(event) => {
                          if (canDrag && reorder.draggingJobId) event.preventDefault();
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          if (canDrag) reorder.dropOn(job.id);
                        }}
                        onDragEnd={reorder.endDrag}
                      >
                        <TableCell>
                          <QueueItem
                            job={job}
                            onDownloadAgain={
                              view === "history" ? setOptionsJob : undefined
                            }
                            onMoveUp={
                              canDrag && reorder.canMoveUp(job.id)
                                ? () => reorder.move(job.id, -1)
                                : undefined
                            }
                            onMoveDown={
                              canDrag && reorder.canMoveDown(job.id)
                                ? () => reorder.move(job.id, 1)
                                : undefined
                            }
                          />
                        </TableCell>
                      </TableRow>
                    </Fragment>
                  );
                }}
              />
            )}
          </JobWorkspace>
        )}
      </main>

      <AlertDialog
        open={confirmClearHistory}
        onOpenChange={setConfirmClearHistory}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear download history?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes {counts.done} finished download
              {counts.done === 1 ? "" : "s"} from history. Downloaded files are
              not deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              variant="outline"
              size="cta"
              onClick={() => setConfirmClearHistory(false)}
            >
              Keep history
            </Button>
            <Button size="cta" onClick={() => void clearHistory()}>
              Clear history
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <DuplicateDownloadDialog />
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
      {showBatchImport && (
        <BatchImportModal
          onClose={() => setShowBatchImport(false)}
          onQueued={() => setView("queue")}
        />
      )}
      {optionsJob && (
        <JobOptionsModal
          job={optionsJob}
          onClose={() => setOptionsJob(null)}
          onQueued={() => setView("queue")}
        />
      )}
    </div>
  );
}
