import { Fragment, useEffect, useMemo, useState } from "react";
import UrlBar from "./components/UrlBar";
import ProbeView from "./components/ProbeView";
import QueueItem from "./components/QueueItem";
import SettingsModal from "./components/SettingsModal";
import DependencyBanner from "./components/DependencyBanner";
import BatchImportModal from "./components/BatchImportModal";
import JobOptionsModal from "./components/JobOptionsModal";
import Icon from "./components/Icon";
import OutputDirMenu from "./components/OutputDirMenu";
import { api, events, type UnlistenFn } from "./lib/api";
import {
  ffmpegHealth,
  jobs,
  initJobs,
  settings,
  initSettings,
  initYtdlpStatus,
  refreshDependencyHealth,
  clearTerminalHistory,
  reorderJobs,
  platform as platformStore,
  useStore,
  ytdlpStatus,
} from "./lib/stores";
import { errorMessage } from "./lib/format";
import type { ExtractionResult, Job, JobState, ProbeResult } from "./lib/types";
import { cn } from "./lib/cn";

/** Page gutter shared by the view nav and the main scroll area. */
const CENTERED = "mx-auto w-full max-w-[900px]";
const A = {
  topbar:
    "flex h-[38px] items-center justify-between border-b border-border bg-panel py-2 pr-2 pl-4 select-none app-drag " +
    "[&_button]:app-no-drag [&_input]:app-no-drag [&_select]:app-no-drag [&_a]:app-no-drag",
  brand: "flex items-center gap-2 text-base font-bold",
  logo: "inline-flex size-5 shrink-0 [&>svg]:block [&>svg]:size-full [&>svg]:rounded-[5px]",
  status: "flex items-center gap-3 text-[0.85rem] text-muted",
  icon: "relative cursor-pointer rounded-md px-2 py-[0.3rem] text-[1.1rem] text-inherit hover:bg-hover",
  statusDot:
    "absolute top-0.5 right-0.5 size-[7px] rounded-full border-[1.5px] border-panel",
  windowControls: "ml-1 flex app-no-drag",
  wc: "inline-flex h-[30px] w-[38px] cursor-pointer items-center justify-center rounded-md p-0 text-muted hover:bg-hover hover:text-inherit",
  wcClose: "hover:!bg-[#e54848] hover:!text-white",
  viewNav: cn(CENTERED, "flex gap-1 border-b border-border px-4 pt-2"),
  viewTab:
    "-mb-px inline-flex cursor-pointer items-center gap-[0.45rem] rounded-t-md border-b-2 border-transparent px-4 py-[0.6rem] text-[0.9rem] font-medium text-muted hover:text-inherit",
  viewTabActive: "border-b-accent text-accent",
  tabIcon: "text-base opacity-85",
  badge:
    "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[9px] bg-hover px-1.5 text-[0.7rem] font-bold text-muted",
  badgeActive: "!bg-accent !text-accent-contrast",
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
    "mb-2 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-[0.65rem]",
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
  empty: "border-y border-border px-4 py-12 text-center text-muted",
  /** The list's own bottom border stands in for the last row's. */
  list: "flex flex-col border-y border-border [&>*:last-child>div]:border-b-0",
  historyDay:
    "sticky top-0 z-1 m-0 border-b border-border py-[0.55rem] text-[0.72rem] tracking-[0.08em] text-muted uppercase backdrop-blur-[8px] bg-[color-mix(in_srgb,var(--bg)_94%,transparent)]",
  jobShell: "min-w-0",
  jobShellDraggable: "cursor-grab hover:bg-accent/4 active:cursor-grabbing",
} as const;
const YTDLP_DOT: Record<string, string> = {
  updating: "bg-accent",
  error: "bg-danger",
};

const PROBE_KEY = "fetchlane-active-probe";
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

function normalizeStoredProbe(value: unknown): ExtractionResult | null {
  if (!value || typeof value !== "object") return null;
  const maybeExtraction = value as Partial<ExtractionResult>;
  if (maybeExtraction.probe && maybeExtraction.backend) {
    return maybeExtraction as ExtractionResult;
  }
  const legacyProbe = value as ProbeResult;
  return {
    requestedUrl: legacyProbe.originalUrl,
    backend: "ytdlp",
    capability: { kind: "supported", reason: null, backend: "ytdlp" },
    probe: legacyProbe,
    sources: [],
    warnings: [],
  };
}

export default function App() {
  const jobMap = useStore(jobs);
  const appSettings = useStore(settings);
  const status = useStore(ytdlpStatus);
  const ffmpeg = useStore(ffmpegHealth);
  const [isMaximized, setIsMaximized] = useState(false);
  const [platform, setPlatform] = useState<NodeJS.Platform>("linux");
  const [probe, setProbeState] = useState<ExtractionResult | null>(null);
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
  const [urlRequest, setUrlRequest] = useState<{
    url: string;
    id: number;
  } | null>(null);
  const isMac = platform === "darwin";

  useEffect(() => {
    let cancelled = false;
    let unlisten: UnlistenFn | undefined;

    void (async () => {
      void refreshDependencyHealth();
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

  function setProbe(next: ExtractionResult | null) {
    setProbeState(next);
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

  function resumePaused() {
    for (const job of activeJobs) {
      if (job.state === "paused") void api.resume(job.id);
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

  const ytdlpTone =
    status.phase === "error"
      ? "error"
      : status.phase === "updating"
        ? "updating"
        : status.updateAvailable
          ? "available"
          : "ready";
  const ytdlpHint =
    status.phase === "checking"
      ? "Checking for updates"
      : status.phase === "updating"
        ? "Updating"
        : status.error
          ? "Update failed"
          : status.updateAvailable && status.latestKnown
            ? `Update ${status.latestKnown}`
            : "Up to date";

  return (
    <div className={"flex h-screen flex-col overflow-hidden"}>
      <header className={cn(A.topbar, isMac && "pl-[84px]")}>
        <div className={A.brand}>
          <span className={A.logo} aria-hidden="true">
            <svg viewBox="0 0 512 512" focusable="false">
              <rect
                width="512"
                height="512"
                rx="112"
                fill="url(#fetchlane-logo-bg)"
              />
              <rect
                x="216"
                y="96"
                width="80"
                height="200"
                rx="20"
                fill="url(#fetchlane-logo-arrow)"
              />
              <path
                d="M128 260h256L256 408z"
                fill="url(#fetchlane-logo-arrow)"
              />
              <rect
                x="128"
                y="432"
                width="256"
                height="32"
                rx="16"
                fill="#fff"
                opacity="0.85"
              />
              <defs>
                <linearGradient
                  id="fetchlane-logo-bg"
                  x1="0"
                  y1="0"
                  x2="1"
                  y2="1"
                >
                  <stop offset="0%" stopColor="#6b78ff" />
                  <stop offset="100%" stopColor="#3b41a8" />
                </linearGradient>
                <linearGradient
                  id="fetchlane-logo-arrow"
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop offset="0%" stopColor="#fff" />
                  <stop offset="100%" stopColor="#e0e4ff" />
                </linearGradient>
              </defs>
            </svg>
          </span>
          <span>Fetchlane</span>
        </div>
        <div className={A.status}>
          <OutputDirMenu />
          <button
            className={A.icon}
            onClick={() => setShowSettings(true)}
            title={
              ytdlpTone === "ready" ? "Settings" : `Settings — ${ytdlpHint}`
            }
            aria-label="Open settings"
          >
            <Icon name="settings" size={17} />
            {ytdlpTone !== "ready" && (
              <span
                className={cn(A.statusDot, YTDLP_DOT[ytdlpTone] ?? "bg-warn")}
                aria-hidden="true"
              />
            )}
          </button>
          {!isMac && (
            <div className={A.windowControls}>
              <button
                className={A.wc}
                onClick={() => void api.windowMinimize()}
                title="Minimize"
                aria-label="Minimize"
              >
                <Icon name="window-minimize" size={10} />
              </button>
              <button
                className={A.wc}
                onClick={() => void api.windowToggleMaximize()}
                title={isMaximized ? "Restore" : "Maximize"}
                aria-label={isMaximized ? "Restore" : "Maximize"}
              >
                <Icon
                  name={isMaximized ? "window-restore" : "window-maximize"}
                  size={10}
                />
              </button>
              <button
                className={cn(A.wc, A.wcClose)}
                onClick={() => void api.windowClose()}
                title="Close"
                aria-label="Close"
              >
                <Icon name="window-close" size={10} />
              </button>
            </div>
          )}
        </div>
      </header>

      <nav className={A.viewNav} aria-label="Primary views">
        <button
          className={cn(A.viewTab, view === "download" && A.viewTabActive)}
          onClick={() => setView("download")}
          aria-current={view === "download" ? "page" : undefined}
        >
          <span className={A.tabIcon} aria-hidden="true">
            ⬇
          </span>{" "}
          Download
        </button>
        <button
          className={cn(A.viewTab, view === "queue" && A.viewTabActive)}
          onClick={() => setView("queue")}
          aria-current={view === "queue" ? "page" : undefined}
        >
          <span className={A.tabIcon} aria-hidden="true">
            ≡
          </span>{" "}
          Queue
          {counts.active > 0 && (
            <span className={cn(A.badge, A.badgeActive)}>{counts.active}</span>
          )}
        </button>
        <button
          className={cn(A.viewTab, view === "history" && A.viewTabActive)}
          onClick={() => setView("history")}
          aria-current={view === "history" ? "page" : undefined}
        >
          <span className={A.tabIcon} aria-hidden="true">
            ◷
          </span>{" "}
          History
          {counts.done > 0 && <span className={A.badge}>{counts.done}</span>}
        </button>
      </nav>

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
          <>
            <DependencyBanner
              ffmpeg={ffmpeg}
              onOpenSettings={() => setShowSettings(true)}
              onRefresh={() => void refreshDependencyHealth()}
            />
            <UrlBar
              onProbe={setProbe}
              urlRequest={urlRequest}
              onBatchImport={() => setShowBatchImport(true)}
            />
            {probe && (
              <ProbeView
                key={probe.requestedUrl}
                probe={probe}
                onClear={() => setProbe(null)}
              />
            )}
            {counts.active > 0 && (
              <button className={A.gotoQueue} onClick={() => setView("queue")}>
                {counts.active} active download{counts.active === 1 ? "" : "s"}{" "}
                — view queue →
              </button>
            )}
          </>
        ) : (
          <section className={"mt-0"}>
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
                        onClick={() => void api.pauseAll()}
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
              <div className={A.list}>
                {filtered.map((job, index) => {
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
                        <h3 className={A.historyDay}>{historyDayLabel(job)}</h3>
                      )}
                      <div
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
                      </div>
                    </Fragment>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </main>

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
