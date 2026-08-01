import { Fragment, useEffect, useMemo, useState } from "react";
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
import Icon from "@/components/Icon";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { TableCell, TableRow } from "@/components/ui/table";
import { api, events, type UnlistenFn } from "@/lib/api";
import {
  jobs,
  initJobs,
  initSettings,
  initYtdlpStatus,
  clearTerminalHistory,
  reorderJobs,
  platform as platformStore,
  useStore,
  ytdlpStatus,
} from "@/lib/stores";
import { errorMessage } from "@/lib/format";
import type { Job, JobState } from "@/lib/types";
import { cn } from "@/lib/cn";

/** Page gutter shared by the view nav and the main scroll area. */
const CENTERED = "mx-auto w-full max-w-[900px]";
const A = {
  viewNav: cn(CENTERED, "flex gap-1 border-b border-border px-4 pt-2"),
  viewTab:
    "-mb-px inline-flex cursor-pointer items-center gap-[0.45rem] rounded-t-md border-b-2 border-transparent px-4 py-[0.6rem] text-[0.9rem] font-medium text-muted hover:text-inherit",
  viewTabActive: "border-b-accent text-accent",
  tabIcon: "inline-grid size-4 shrink-0 place-items-center opacity-85 [&>svg]:block",
  main: cn(CENTERED, "min-h-0 flex-1 overflow-y-auto p-5"),
  /** Inline notices: startup error (danger), clipboard hint (accent), recovery (warn). */
  notice:
    "flex items-center justify-between gap-4 rounded-lg px-[0.85rem] py-3 max-sm:flex-col max-sm:items-stretch",
  noticeDanger: "mb-4 border border-edge-danger bg-danger/8",
  noticeAccent:
    "mb-[0.8rem] border border-[color-mix(in_srgb,var(--accent)_42%,var(--border))] bg-accent/8 py-[0.7rem]",
  noticeWarn: "my-3 border border-edge-warn bg-warn/9",
  noticeBody: "grid min-w-0 gap-[0.2rem]",
  noticeMuted: "truncate text-[0.8rem] text-muted",
  gotoQueue:
    "mt-4 inline-block cursor-pointer rounded-lg border border-edge-accent bg-accent/14 px-[0.9rem] py-2 text-[0.85rem] font-medium text-accent hover:bg-accent/22",
  queueHead:
    "mb-3 flex flex-wrap items-center justify-between gap-3",
  tabs: "flex flex-wrap gap-1",
  filterTab:
    "cursor-pointer rounded-lg px-[0.65rem] py-[0.35rem] text-[0.9rem] text-muted",
  filterTabActive: "bg-accent/12 text-accent",
  queueActions:
    "flex flex-[1_1_220px] flex-wrap items-center justify-end gap-[0.35rem]",
  clear:
    "min-h-[34px] cursor-pointer rounded-lg border border-transparent bg-transparent px-[0.65rem] py-[0.35rem] text-[0.85rem] text-muted hover:bg-hover hover:text-inherit",
  clearDanger: "hover:text-danger",
  search:
    "my-3 grid min-h-10 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-[0.55rem] rounded-lg border border-border bg-input px-[0.7rem] text-muted focus-within:border-accent " +
    "[&_input]:min-w-0 [&_input]:border-0 [&_input]:bg-transparent [&_input]:text-text [&_input]:outline-0 " +
    "[&_button]:cursor-pointer [&_button]:border-0 [&_button]:bg-transparent [&_button]:text-[0.78rem] [&_button]:text-muted [&_button:hover]:text-accent",
  reorderHint: "mt-[-0.25rem] mb-[0.7rem] text-[0.75rem] text-muted",
  actionError: "my-3 text-[0.82rem] text-danger",
  empty: "px-4 py-12 text-center text-muted",
  /** Individual rows provide separation; the list itself stays borderless. */
  list: "flex flex-col [&>*:last-child>div]:border-b-0",
  historyDay:
    "sticky top-0 z-1 m-0 border-b border-border py-[0.55rem] text-[0.72rem] tracking-[0.08em] text-muted uppercase backdrop-blur-[8px] bg-[color-mix(in_srgb,var(--bg)_94%,transparent)]",
  jobShell: "min-w-0",
  jobShellDraggable: "cursor-grab hover:bg-accent/4 active:cursor-grabbing",
} as const;
const VIEW_KEY = "fetchlane-view";
type View = "download" | "queue" | "history";
type QueueFilter = "all" | "running" | "queued" | "paused";
type HistoryFilter = "all" | "completed" | "failed" | "cancelled";

function historyDayKey(job: Job): string {
  return new Date(job.finishedAt ?? job.createdAt).toDateString();
}

function historyDayLabel(job: Job): string {
  const date = new Date(job.finishedAt ?? job.createdAt);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
    year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
  }).format(date);
}

export default function App() {
  const jobMap = useStore(jobs);
  const status = useStore(ytdlpStatus);
  const [isMaximized, setIsMaximized] = useState(false);
  const [platform, setPlatform] = useState<NodeJS.Platform>("linux");
  const [showSettings, setShowSettings] = useState(false);
  const [showBatchImport, setShowBatchImport] = useState(false);
  const [optionsJob, setOptionsJob] = useState<Job | null>(null);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("all");
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [queueQuery, setQueueQuery] = useState("");
  const [draggingJobId, setDraggingJobId] = useState<string | null>(null);
  const [queueActionError, setQueueActionError] = useState<string | null>(null);
  const [reorderAnnouncement, setReorderAnnouncement] = useState("");
  const [startupError, setStartupError] = useState<string | null>(null);
  const [view, setViewState] = useState<View>("download");

  useEffect(() => {
    let cancelled = false;
    let unlisten: UnlistenFn | undefined;

    void (async () => {
      await initSettings();
      await initJobs();
      await initYtdlpStatus();
      if (cancelled) return;

      const storedView = localStorage.getItem(VIEW_KEY);
      if (
        storedView === "download" ||
        storedView === "queue" ||
        storedView === "history"
      ) {
        setViewState(storedView);
      }

      const nextPlatform = await api.windowPlatform();
      if (cancelled) return;
      setPlatform(nextPlatform);
      platformStore.set(nextPlatform);
      setIsMaximized(await api.windowIsMaximized());
      if (cancelled) return;
      unlisten = events.onMaximized(setIsMaximized);
    })().catch((error: unknown) => {
      if (!cancelled) {
        setStartupError(errorMessage(error));
      }
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  function setView(next: View) {
    setViewState(next);
    setQueueActionError(null);
    localStorage.setItem(VIEW_KEY, next);
  }

  const ordered = useMemo(() => {
    const order: JobState[] = [
      "running",
      "pausing",
      "paused",
      "queued",
      "failed",
      "completed",
      "cancelled",
    ];
    return [...jobMap.values()].sort((a, b) => {
      const stateOrder = order.indexOf(a.state) - order.indexOf(b.state);
      if (stateOrder !== 0) return stateOrder;
      if (a.state === "queued" && b.state === "queued") {
        return (
          (a.queuePosition ?? Number.MAX_SAFE_INTEGER) -
          (b.queuePosition ?? Number.MAX_SAFE_INTEGER)
        );
      }
      if (
        ["completed", "failed", "cancelled"].includes(a.state) &&
        ["completed", "failed", "cancelled"].includes(b.state)
      ) {
        return (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt);
      }
      return a.createdAt - b.createdAt;
    });
  }, [jobMap]);

  const matchesQuery = (job: Job) => {
    const query = queueQuery.trim().toLocaleLowerCase();
    if (!query) return true;
    return [
      job.spec.title,
      job.spec.url,
      job.spec.presetId,
      job.spec.collection?.title,
      job.error,
      job.outputFile,
      job.state,
    ].some((value) => value?.toLocaleLowerCase().includes(query));
  };

  const activeJobs = useMemo(
    () =>
      ordered.filter((job) =>
        ["running", "pausing", "paused", "queued"].includes(job.state),
      ),
    [ordered],
  );
  const historyJobs = useMemo(
    () =>
      [...jobMap.values()]
        .filter((job) =>
          ["completed", "failed", "cancelled"].includes(job.state),
        )
        .sort(
          (a, b) =>
            (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt),
        ),
    [jobMap],
  );
  const filtered = useMemo(() => {
    const source = view === "history" ? historyJobs : activeJobs;
    return source.filter((job) => {
      if (view === "history") {
        if (historyFilter !== "all" && job.state !== historyFilter)
          return false;
      } else if (queueFilter !== "all") {
        if (queueFilter === "running") {
          if (job.state !== "running" && job.state !== "pausing") return false;
        } else if (job.state !== queueFilter) {
          return false;
        }
      }
      return matchesQuery(job);
    });
  }, [activeJobs, historyFilter, historyJobs, queueFilter, queueQuery, view]);

  const counts = useMemo(
    () => ({
      active: activeJobs.length,
      running: activeJobs.filter((job) =>
        ["running", "pausing"].includes(job.state),
      ).length,
      queued: activeJobs.filter((job) => job.state === "queued").length,
      pausable: activeJobs.filter((job) =>
        ["running", "queued"].includes(job.state),
      ).length,
      paused: activeJobs.filter((job) => job.state === "paused").length,
      done: historyJobs.length,
      completed: historyJobs.filter((job) => job.state === "completed").length,
      failed: historyJobs.filter((job) => job.state === "failed").length,
      cancelled: historyJobs.filter((job) => job.state === "cancelled").length,
      recovered: activeJobs.filter(
        (job) =>
          job.state === "paused" &&
          job.error?.startsWith("Interrupted before completion"),
      ).length,
    }),
    [activeJobs, historyJobs],
  );

  const queuedIds = useMemo(
    () =>
      activeJobs
        .filter((job) => job.state === "queued" && job.queuePosition !== null)
        .sort(
          (a, b) =>
            (a.queuePosition ?? Number.MAX_SAFE_INTEGER) -
            (b.queuePosition ?? Number.MAX_SAFE_INTEGER),
        )
        .map((job) => job.id),
    [activeJobs],
  );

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
    <div className={"flex h-screen flex-col overflow-hidden"}>
      <AppHeader
        platform={platform}
        isMaximized={isMaximized}
        ytdlpStatus={status}
        onOpenSettings={() => setShowSettings(true)}
      />

      <Tabs
        value={view}
        onValueChange={(value) => setView(value as View)}
      >
        <nav className={A.viewNav} aria-label="Primary views">
          <TabsList className="flex flex-wrap">
        <TabsTrigger
          value="download"
          className={cn(A.viewTab, view === "download" && A.viewTabActive)}
        >
          <span className={A.tabIcon}><Icon name="download" /></span>
          Download
        </TabsTrigger>
        <TabsTrigger
          value="queue"
          className={cn(A.viewTab, view === "queue" && A.viewTabActive)}
        >
          <span className={A.tabIcon}><Icon name="list" /></span>
          Queue
          {counts.active > 0 && (
            <Badge className="min-w-[18px] text-[0.7rem]" variant="default">
              {counts.active}
            </Badge>
          )}
        </TabsTrigger>
        <TabsTrigger
          value="history"
          className={cn(A.viewTab, view === "history" && A.viewTabActive)}
        >
          <span className={A.tabIcon}><Icon name="history" /></span>
          History
          {counts.done > 0 && (
            <Badge className="min-w-[18px] text-[0.7rem]" variant="secondary">
              {counts.done}
            </Badge>
          )}
        </TabsTrigger>
          </TabsList>
        </nav>
      </Tabs>

      <main className={A.main}>
        {startupError && (
          <div className={cn(A.notice, A.noticeDanger)} role="alert">
            <div className={A.noticeBody}>
              <strong>Fetchlane could not finish starting.</strong>
              <span className="text-[0.8rem] text-muted">{startupError}</span>
            </div>
            <button
              className="flex-none cursor-pointer rounded-[7px] border border-danger bg-panel px-3 py-[0.45rem] text-danger"
              type="button"
              onClick={() => window.location.reload()}
            >
              Reload app
            </button>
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
            <div className={A.queueHead}>
              <div className={A.tabs}>
                {view === "queue" ? (
                  <>
                    <button
                      className={cn(
                        A.filterTab,
                        queueFilter === "all" && A.filterTabActive,
                      )}
                      aria-pressed={queueFilter === "all"}
                      onClick={() => setQueueFilter("all")}
                    >
                      All ({counts.active})
                    </button>
                    <button
                      className={cn(
                        A.filterTab,
                        queueFilter === "running" && A.filterTabActive,
                      )}
                      aria-pressed={queueFilter === "running"}
                      onClick={() => setQueueFilter("running")}
                    >
                      Running ({counts.running})
                    </button>
                    <button
                      className={cn(
                        A.filterTab,
                        queueFilter === "queued" && A.filterTabActive,
                      )}
                      aria-pressed={queueFilter === "queued"}
                      onClick={() => setQueueFilter("queued")}
                    >
                      Queued ({counts.queued})
                    </button>
                    <button
                      className={cn(
                        A.filterTab,
                        queueFilter === "paused" && A.filterTabActive,
                      )}
                      aria-pressed={queueFilter === "paused"}
                      onClick={() => setQueueFilter("paused")}
                    >
                      Paused ({counts.paused})
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className={cn(
                        A.filterTab,
                        historyFilter === "all" && A.filterTabActive,
                      )}
                      aria-pressed={historyFilter === "all"}
                      onClick={() => setHistoryFilter("all")}
                    >
                      All ({counts.done})
                    </button>
                    <button
                      className={cn(
                        A.filterTab,
                        historyFilter === "completed" && A.filterTabActive,
                      )}
                      aria-pressed={historyFilter === "completed"}
                      onClick={() => setHistoryFilter("completed")}
                    >
                      Completed ({counts.completed})
                    </button>
                    <button
                      className={cn(
                        A.filterTab,
                        historyFilter === "failed" && A.filterTabActive,
                      )}
                      aria-pressed={historyFilter === "failed"}
                      onClick={() => setHistoryFilter("failed")}
                    >
                      Failed ({counts.failed})
                    </button>
                    <button
                      className={cn(
                        A.filterTab,
                        historyFilter === "cancelled" && A.filterTabActive,
                      )}
                      aria-pressed={historyFilter === "cancelled"}
                      onClick={() => setHistoryFilter("cancelled")}
                    >
                      Cancelled ({counts.cancelled})
                    </button>
                  </>
                )}
              </div>
              <div className={A.queueActions}>
                {view === "queue" ? (
                  <>
                    {counts.pausable > 0 && (
                      <button
                        className={A.clear}
                        onClick={() => void pauseAll()}
                      >
                        Pause all
                      </button>
                    )}
                    {counts.paused > 0 && (
                      <button className={A.clear} onClick={resumePaused}>
                        Resume paused
                      </button>
                    )}
                  </>
                ) : (
                  counts.done > 0 && (
                    <button
                      className={cn(A.clear, A.clearDanger)}
                      onClick={() => void clearHistory()}
                    >
                      Clear history
                    </button>
                  )
                )}
              </div>
            </div>
            {(view === "queue" ? activeJobs.length : historyJobs.length) >
              0 && (
              <div className={A.search}>
                <span aria-hidden="true">⌕</span>
                <input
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
                  <button
                    type="button"
                    onClick={() => setQueueQuery("")}
                    aria-label="Clear search"
                  >
                    Clear
                  </button>
                )}
              </div>
            )}
            {view === "queue" && counts.queued > 1 && (
              <p className={A.reorderHint}>
                Drag queued downloads to reorder them, or use their move
                buttons.
              </p>
            )}
            <p className="sr-only" aria-live="polite" aria-atomic="true">
              {reorderAnnouncement}
            </p>
            {queueActionError && (
              <p className={A.actionError} role="alert">
                {queueActionError}
              </p>
            )}
            {view === "queue" && counts.recovered > 0 && (
              <div className={cn(A.notice, A.noticeWarn)} role="status">
                <div className={A.noticeBody}>
                  <strong className="text-[0.86rem]">
                    {counts.recovered} interrupted download
                    {counts.recovered === 1 ? "" : "s"} recovered
                  </strong>
                  <span className={A.noticeMuted}>
                    Partial files are preserved and yt-dlp will continue them
                    when resumed.
                  </span>
                </div>
                <button
                  className="min-h-[34px] flex-none cursor-pointer rounded-[7px] border border-edge-warn bg-panel px-3 py-[0.4rem] text-[0.8rem] font-[650] text-inherit hover:bg-hover"
                  onClick={resumePaused}
                >
                  Resume recovered
                </button>
              </div>
            )}
            {filtered.length === 0 ? (
              <div className={A.empty}>
                {view === "history" ? (
                  historyJobs.length === 0 ? (
                    "Finished downloads will appear here."
                  ) : (
                    "No history matches these filters."
                  )
                ) : activeJobs.length === 0 ? (
                  <>
                    No active downloads. Switch to{" "}
                    <button
                      className={
                        "cursor-pointer border-none bg-none p-0 text-accent underline"
                      }
                      onClick={() => setView("download")}
                    >
                      Download
                    </button>{" "}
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
                renderRow={(job, index) => {
                  const queuedIndex = queuedIds.indexOf(job.id);
                  const canDrag =
                    view === "queue" &&
                    job.state === "queued" &&
                    job.queuePosition !== null;
                  const showDay =
                    view === "history" &&
                    (index === 0 ||
                      historyDayKey(filtered[index - 1]) !==
                        historyDayKey(job));
                  return (
                    <Fragment key={job.id}>
                      {showDay && (
                        <TableRow className="hover:!bg-transparent">
                          <TableCell><h3 className={A.historyDay}>{historyDayLabel(job)}</h3></TableCell>
                        </TableRow>
                      )}
                      <TableRow
                        className={cn(
                          A.jobShell,
                          canDrag && A.jobShellDraggable,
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
