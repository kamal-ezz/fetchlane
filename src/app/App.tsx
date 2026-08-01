import { Fragment, useMemo, useState, type ButtonHTMLAttributes } from "react";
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
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { clearTerminalHistory, jobs, reorderJobs } from "@/stores/jobs";
import { useStore } from "@/stores/store";
import { errorMessage } from "@/lib/format";
import type { Job } from "@/lib/types";
import { cn } from "@/lib/cn";
import { useDesktopWindow } from "@/app/use-desktop-window";
import PrimaryNavigation, { type AppView } from "@/app/PrimaryNavigation";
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

function FilterButton({
  active,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { active: boolean }) {
  return (
    <Button variant="ghost"
      className={cn(
        "cursor-pointer rounded-lg px-[0.65rem] py-[0.35rem] text-[0.9rem] text-muted",
        active && "bg-accent/12 text-accent",
        className,
      )}
      aria-pressed={active}
      {...props}
    />
  );
}

export default function App() {
  const jobMap = useStore(jobs);
  const { isMaximized, platform, startupError } = useDesktopWindow();
  const [showSettings, setShowSettings] = useState(false);
  const [showBatchImport, setShowBatchImport] = useState(false);
  const [optionsJob, setOptionsJob] = useState<Job | null>(null);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("all");
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [queueQuery, setQueueQuery] = useState("");
  const [draggingJobId, setDraggingJobId] = useState<string | null>(null);
  const [queueActionError, setQueueActionError] = useState<string | null>(null);
  const [reorderAnnouncement, setReorderAnnouncement] = useState("");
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
  const historyJobs = useMemo(() => selectHistoryJobs(jobMap), [jobMap]);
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

  async function clearHistory() {
    if (!window.confirm(`Remove ${counts.done} finished jobs from history?`))
      return;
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

  async function applyQueueOrder(ids: string[], movedId: string) {
    setQueueActionError(null);
    try {
      const authoritative = await reorderJobs(ids);
      const position = authoritative.indexOf(movedId);
      const moved = jobMap.get(movedId);
      if (position >= 0) {
        setReorderAnnouncement(
          `Moved ${moved?.spec.title ?? "download"} to position ${position + 1} of ${authoritative.length}.`,
        );
      }
    } catch (error) {
      setQueueActionError(errorMessage(error));
    }
  }

  function moveQueuedJob(id: string, direction: -1 | 1) {
    const index = queuedIds.indexOf(id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= queuedIds.length) return;
    const next = [...queuedIds];
    [next[index], next[target]] = [next[target], next[index]];
    void applyQueueOrder(next, id);
  }

  function dropQueuedJob(targetId: string) {
    if (!draggingJobId || draggingJobId === targetId) return;
    const movedId = draggingJobId;
    const next = queuedIds.filter((id) => id !== movedId);
    const targetIndex = next.indexOf(targetId);
    if (targetIndex < 0) return;
    next.splice(targetIndex, 0, movedId);
    setDraggingJobId(null);
    void applyQueueOrder(next, movedId);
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
          <div className="mb-4 flex items-center justify-between gap-4 rounded-lg border border-edge-danger bg-danger/8 px-[0.85rem] py-3 max-sm:flex-col max-sm:items-stretch" role="alert">
            <div className="grid min-w-0 gap-[0.2rem]">
              <strong>Fetchlane could not finish starting.</strong>
              <span className="text-[0.8rem] text-muted">{startupError}</span>
            </div>
            <Button variant="ghost"
              className="flex-none cursor-pointer rounded-[7px] border border-danger bg-panel px-3 py-[0.45rem] text-danger"
              type="button"
              onClick={() => window.location.reload()}
            >
              Reload app
            </Button>
          </div>
        )}
        {view === "download" ? (
          <DownloadView
            activeDownloadCount={counts.active}
            onOpenBatchImport={() => setShowBatchImport(true)}
            onShowQueue={() => setView("queue")}
          />
        ) : (
          <JobWorkspace>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1">
                {view === "queue" ? (
                  <>
                    <FilterButton
                      active={queueFilter === "all"}
                      onClick={() => setQueueFilter("all")}
                    >
                      All ({counts.active})
                    </FilterButton>
                    <FilterButton
                      active={queueFilter === "running"}
                      onClick={() => setQueueFilter("running")}
                    >
                      Running ({counts.running})
                    </FilterButton>
                    <FilterButton
                      active={queueFilter === "queued"}
                      onClick={() => setQueueFilter("queued")}
                    >
                      Queued ({counts.queued})
                    </FilterButton>
                    <FilterButton
                      active={queueFilter === "paused"}
                      onClick={() => setQueueFilter("paused")}
                    >
                      Paused ({counts.paused})
                    </FilterButton>
                  </>
                ) : (
                  <>
                    <FilterButton
                      active={historyFilter === "all"}
                      onClick={() => setHistoryFilter("all")}
                    >
                      All ({counts.done})
                    </FilterButton>
                    <FilterButton
                      active={historyFilter === "completed"}
                      onClick={() => setHistoryFilter("completed")}
                    >
                      Completed ({counts.completed})
                    </FilterButton>
                    <FilterButton
                      active={historyFilter === "failed"}
                      onClick={() => setHistoryFilter("failed")}
                    >
                      Failed ({counts.failed})
                    </FilterButton>
                    <FilterButton
                      active={historyFilter === "cancelled"}
                      onClick={() => setHistoryFilter("cancelled")}
                    >
                      Cancelled ({counts.cancelled})
                    </FilterButton>
                  </>
                )}
              </div>
              <div className="flex flex-[1_1_220px] flex-wrap items-center justify-end gap-[0.35rem]">
                {view === "queue" ? (
                  <>
                    {counts.pausable > 0 && (
                      <Button variant="ghost"
                        className="min-h-[34px] cursor-pointer rounded-lg border border-transparent bg-transparent px-[0.65rem] py-[0.35rem] text-[0.85rem] text-muted hover:bg-hover hover:text-inherit"
                        onClick={() => void pauseAll()}
                      >
                        Pause all
                      </Button>
                    )}
                    {counts.paused > 0 && (
                      <Button variant="ghost" className="min-h-[34px] cursor-pointer rounded-lg border border-transparent bg-transparent px-[0.65rem] py-[0.35rem] text-[0.85rem] text-muted hover:bg-hover hover:text-inherit" onClick={resumePaused}>
                        Resume paused
                      </Button>
                    )}
                  </>
                ) : (
                  counts.done > 0 && (
                    <Button variant="ghost"
                      className="min-h-[34px] cursor-pointer rounded-lg border border-transparent bg-transparent px-[0.65rem] py-[0.35rem] text-[0.85rem] text-muted hover:bg-hover hover:text-danger"
                      onClick={() => void clearHistory()}
                    >
                      Clear history
                    </Button>
                  )
                )}
              </div>
            </div>
            {(view === "queue" ? activeJobs.length : historyJobs.length) >
              0 && (
              <div className="my-3 grid min-h-10 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-[0.55rem] rounded-lg border border-border bg-input px-[0.7rem] text-muted focus-within:border-accent">
                <span aria-hidden="true">⌕</span>
                <Input
                  className="min-w-0 border-0 bg-transparent text-text outline-0"
                  type="search"
                  dir="auto"
                  value={queueQuery}
                  onChange={(event) => setQueueQuery(event.currentTarget.value)}
                  placeholder={
                    view === "history"
                      ? "Search download history"
                      : "Search active downloads"
                  }
                  aria-label={
                    view === "history"
                      ? "Search download history"
                      : "Search download queue"
                  }
                />
                {queueQuery && (
                  <Button variant="ghost"
                    className="cursor-pointer border-0 bg-transparent text-[0.78rem] text-muted hover:text-accent"
                    type="button"
                    onClick={() => setQueueQuery("")}
                    aria-label="Clear search"
                  >
                    Clear
                  </Button>
                )}
              </div>
            )}
            {view === "queue" && counts.queued > 1 && (
              <p className="mt-[-0.25rem] mb-[0.7rem] text-[0.75rem] text-muted">
                Drag queued downloads to reorder them, or use their move
                buttons.
              </p>
            )}
            <p className="sr-only" aria-live="polite" aria-atomic="true">
              {reorderAnnouncement}
            </p>
            {queueActionError && (
              <p className="my-3 text-[0.82rem] text-danger" role="alert">
                {queueActionError}
              </p>
            )}
            {view === "queue" && counts.recovered > 0 && (
              <div className="my-3 flex items-center justify-between gap-4 rounded-lg border border-edge-warn bg-warn/9 px-[0.85rem] py-3 max-sm:flex-col max-sm:items-stretch" role="status">
                <div className="grid min-w-0 gap-[0.2rem]">
                  <strong className="text-[0.86rem]">
                    {counts.recovered} interrupted download
                    {counts.recovered === 1 ? "" : "s"} recovered
                  </strong>
                  <span className="truncate text-[0.8rem] text-muted">
                    Partial files are preserved and yt-dlp will continue them
                    when resumed.
                  </span>
                </div>
                <Button variant="ghost"
                  className="min-h-[34px] flex-none cursor-pointer rounded-[7px] border border-edge-warn bg-panel px-3 py-[0.4rem] text-[0.8rem] font-[650] text-inherit hover:bg-hover"
                  onClick={resumePaused}
                >
                  Resume recovered
                </Button>
              </div>
            )}
            {filtered.length === 0 ? (
              <div className="px-4 py-12 text-center text-muted">
                {view === "history" ? (
                  historyJobs.length === 0 ? (
                    "Finished downloads will appear here."
                  ) : (
                    "No history matches these filters."
                  )
                ) : activeJobs.length === 0 ? (
                  <>
                    No active downloads. Switch to{" "}
                    <Button variant="ghost"
                      className="cursor-pointer border-none bg-none p-0 text-accent underline"
                      onClick={() => setView("download")}
                    >
                      Download
                    </Button>{" "}
                    to add one.
                  </>
                ) : (
                  "No downloads match these filters."
                )}
              </div>
            ) : (
              <JobTable
                jobs={filtered}
                paginationKey={`${view}:${queueFilter}:${historyFilter}:${queueQuery}`}
                renderRow={(job, index, firstOnPage) => {
                  const queuedIndex = queuedIds.indexOf(job.id);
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
                          draggingJobId === job.id && "opacity-45",
                        )}
                        draggable={canDrag}
                        onDragStart={(event) => {
                          if (!canDrag) return;
                          event.dataTransfer.effectAllowed = "move";
                          setDraggingJobId(job.id);
                        }}
                        onDragOver={(event) => {
                          if (canDrag && draggingJobId) event.preventDefault();
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          if (canDrag) dropQueuedJob(job.id);
                        }}
                        onDragEnd={() => setDraggingJobId(null)}
                      >
                        <TableCell>
                          <QueueItem
                            job={job}
                            onDownloadAgain={
                              view === "history" ? setOptionsJob : undefined
                            }
                            onMoveUp={
                              canDrag && queuedIndex > 0
                                ? () => moveQueuedJob(job.id, -1)
                                : undefined
                            }
                            onMoveDown={
                              canDrag && queuedIndex < queuedIds.length - 1
                                ? () => moveQueuedJob(job.id, 1)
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
