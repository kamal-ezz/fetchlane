import { Fragment, useEffect, useMemo, useState } from "react";
import UrlBar from "./components/UrlBar";
import ProbeView from "./components/ProbeView";
import QueueItem from "./components/QueueItem";
import SettingsModal from "./components/SettingsModal";
import DependencyBanner from "./components/DependencyBanner";
import BatchImportModal from "./components/BatchImportModal";
import JobOptionsModal from "./components/JobOptionsModal";
import Icon from "./components/Icon";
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
import type { ExtractionResult, Job, JobState, ProbeResult } from "./lib/types";
import "./App.css";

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
  const [clipboardSuggestion, setClipboardSuggestion] = useState<string | null>(null);
  const [ignoredClipboardUrl, setIgnoredClipboardUrl] = useState<string | null>(null);
  const [urlRequest, setUrlRequest] = useState<{ url: string; id: number } | null>(null);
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

      try {
        const raw = localStorage.getItem(PROBE_KEY);
        if (raw) setProbeState(normalizeStoredProbe(JSON.parse(raw)));
      } catch {
        localStorage.removeItem(PROBE_KEY);
      }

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
        setStartupError(error instanceof Error ? error.message : String(error));
      }
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!appSettings.detectClipboardUrls) {
      setClipboardSuggestion(null);
      return;
    }

    const checkClipboard = async () => {
      try {
        const candidate = await api.clipboardReadUrl();
        if (!active || !candidate || candidate === ignoredClipboardUrl) return;
        const currentInput = localStorage.getItem("fetchlane-url-input");
        if (candidate !== currentInput) setClipboardSuggestion(candidate);
      } catch {
        // Clipboard integration is optional; leave the download flow unaffected.
      }
    };

    void checkClipboard();
    window.addEventListener("focus", checkClipboard);
    return () => {
      active = false;
      window.removeEventListener("focus", checkClipboard);
    };
  }, [appSettings.detectClipboardUrls, ignoredClipboardUrl]);

  function setView(next: View) {
    setViewState(next);
    setQueueActionError(null);
    localStorage.setItem(VIEW_KEY, next);
  }

  function useClipboardSuggestion() {
    if (!clipboardSuggestion) return;
    setUrlRequest({ url: clipboardSuggestion, id: Date.now() });
    setIgnoredClipboardUrl(clipboardSuggestion);
    setClipboardSuggestion(null);
  }

  function dismissClipboardSuggestion() {
    if (clipboardSuggestion) setIgnoredClipboardUrl(clipboardSuggestion);
    setClipboardSuggestion(null);
  }

  function setProbe(next: ExtractionResult | null) {
    setProbeState(next);
    if (next) localStorage.setItem(PROBE_KEY, JSON.stringify(next));
    else localStorage.removeItem(PROBE_KEY);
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
        if (historyFilter !== "all" && job.state !== historyFilter) return false;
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
    if (!window.confirm(`Remove ${counts.done} finished jobs from history?`)) return;
    setQueueActionError(null);
    try {
      await clearTerminalHistory();
    } catch (error) {
      setQueueActionError(error instanceof Error ? error.message : String(error));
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
      setQueueActionError(error instanceof Error ? error.message : String(error));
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

  const ytdlpLabel = status.info ? `yt-dlp ${status.info.version}` : "yt-dlp";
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
    <div className="app">
      <header className={`topbar${isMac ? " mac" : ""}`}>
        <div className="brand">
          <span className="logo" aria-hidden="true">
            <svg viewBox="0 0 512 512" focusable="false">
              <rect width="512" height="512" rx="112" fill="url(#fetchlane-logo-bg)" />
              <rect x="216" y="96" width="80" height="200" rx="20" fill="url(#fetchlane-logo-arrow)" />
              <path d="M128 260h256L256 408z" fill="url(#fetchlane-logo-arrow)" />
              <rect x="128" y="432" width="256" height="32" rx="16" fill="#fff" opacity="0.85" />
              <defs>
                <linearGradient id="fetchlane-logo-bg" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#6b78ff" />
                  <stop offset="100%" stopColor="#3b41a8" />
                </linearGradient>
                <linearGradient id="fetchlane-logo-arrow" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#fff" />
                  <stop offset="100%" stopColor="#e0e4ff" />
                </linearGradient>
              </defs>
            </svg>
          </span>
          <span>Fetchlane</span>
        </div>
        <div className="status">
          <button
            className={`status-chip ${ytdlpTone}`}
            onClick={() => setShowSettings(true)}
            title={status.message ?? `${ytdlpLabel} — ${ytdlpHint}`}
          >
            <span className="status-chip-label">{ytdlpLabel}</span>
            {ytdlpTone !== "ready" && (
              <span className="status-chip-meta">{ytdlpHint}</span>
            )}
          </button>
          {appSettings.outputDir && (
            <button
              className="dir"
              title={`Open ${appSettings.outputDir}`}
              onClick={() => void api.openPath(appSettings.outputDir)}
            >
              <Icon name="folder" size={14} />
              <span>
                {appSettings.outputDir.split(/[\\/]/).filter(Boolean).at(-1) ??
                  appSettings.outputDir}
              </span>
            </button>
          )}
          <button
            className="icon"
            onClick={() => setShowSettings(true)}
            title="Settings"
            aria-label="Open settings"
          >
            <Icon name="settings" size={17} />
          </button>
          {!isMac && (
            <div className="window-controls">
              <button className="wc" onClick={() => void api.windowMinimize()} title="Minimize" aria-label="Minimize">
                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                  <line x1="0" y1="5" x2="10" y2="5" stroke="currentColor" strokeWidth="1" />
                </svg>
              </button>
              <button className="wc" onClick={() => void api.windowToggleMaximize()} title={isMaximized ? "Restore" : "Maximize"} aria-label={isMaximized ? "Restore" : "Maximize"}>
                {isMaximized ? (
                  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1">
                    <rect x="2.5" y="0.5" width="7" height="7" />
                    <rect x="0.5" y="2.5" width="7" height="7" fill="var(--panel)" />
                  </svg>
                ) : (
                  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1">
                    <rect x="0.5" y="0.5" width="9" height="9" />
                  </svg>
                )}
              </button>
              <button className="wc close" onClick={() => void api.windowClose()} title="Close" aria-label="Close">
                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                  <line x1="0" y1="0" x2="10" y2="10" stroke="currentColor" strokeWidth="1" />
                  <line x1="10" y1="0" x2="0" y2="10" stroke="currentColor" strokeWidth="1" />
                </svg>
              </button>
            </div>
          )}
        </div>
      </header>

      <nav className="view-nav" aria-label="Primary views">
        <button
          className={`view-tab${view === "download" ? " active" : ""}`}
          onClick={() => setView("download")}
          aria-current={view === "download" ? "page" : undefined}
        >
          <span className="tab-icon" aria-hidden="true">⬇</span> Download
        </button>
        <button
          className={`view-tab${view === "queue" ? " active" : ""}`}
          onClick={() => setView("queue")}
          aria-current={view === "queue" ? "page" : undefined}
        >
          <span className="tab-icon" aria-hidden="true">≡</span> Queue
          {counts.active > 0 && (
            <span className="badge active-badge">{counts.active}</span>
          )}
        </button>
        <button
          className={`view-tab${view === "history" ? " active" : ""}`}
          onClick={() => setView("history")}
          aria-current={view === "history" ? "page" : undefined}
        >
          <span className="tab-icon" aria-hidden="true">◷</span> History
          {counts.done > 0 && <span className="badge">{counts.done}</span>}
        </button>
      </nav>

      <main>
        {startupError && (
          <div className="startup-error" role="alert">
            <div>
              <strong>Fetchlane could not finish starting.</strong>
              <span>{startupError}</span>
            </div>
            <button type="button" onClick={() => window.location.reload()}>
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
            {clipboardSuggestion && (
              <div className="clipboard-suggestion" role="status">
                <div>
                  <strong>Use copied URL?</strong>
                  <span title={clipboardSuggestion}>{clipboardSuggestion}</span>
                </div>
                <div className="clipboard-actions">
                  <button onClick={dismissClipboardSuggestion}>Dismiss</button>
                  <button className="accept" onClick={useClipboardSuggestion}>
                    Use URL
                  </button>
                </div>
              </div>
            )}
            <UrlBar
              onProbe={setProbe}
              urlRequest={urlRequest}
              onBatchImport={() => setShowBatchImport(true)}
            />
            {probe && <ProbeView probe={probe} onClear={() => setProbe(null)} />}
            {counts.active > 0 && (
              <button className="goto-queue" onClick={() => setView("queue")}>
                {counts.active} active download{counts.active === 1 ? "" : "s"} — view queue →
              </button>
            )}
          </>
        ) : (
          <section className="queue">
            <div className="queue-head">
              <div className="tabs">
                {view === "queue" ? (
                  <>
                    <button className={queueFilter === "all" ? "active" : ""} aria-pressed={queueFilter === "all"} onClick={() => setQueueFilter("all")}>All ({counts.active})</button>
                    <button className={queueFilter === "running" ? "active" : ""} aria-pressed={queueFilter === "running"} onClick={() => setQueueFilter("running")}>Running ({counts.running})</button>
                    <button className={queueFilter === "queued" ? "active" : ""} aria-pressed={queueFilter === "queued"} onClick={() => setQueueFilter("queued")}>Queued ({counts.queued})</button>
                    <button className={queueFilter === "paused" ? "active" : ""} aria-pressed={queueFilter === "paused"} onClick={() => setQueueFilter("paused")}>Paused ({counts.paused})</button>
                  </>
                ) : (
                  <>
                    <button className={historyFilter === "all" ? "active" : ""} aria-pressed={historyFilter === "all"} onClick={() => setHistoryFilter("all")}>All ({counts.done})</button>
                    <button className={historyFilter === "completed" ? "active" : ""} aria-pressed={historyFilter === "completed"} onClick={() => setHistoryFilter("completed")}>Completed ({counts.completed})</button>
                    <button className={historyFilter === "failed" ? "active" : ""} aria-pressed={historyFilter === "failed"} onClick={() => setHistoryFilter("failed")}>Failed ({counts.failed})</button>
                    <button className={historyFilter === "cancelled" ? "active" : ""} aria-pressed={historyFilter === "cancelled"} onClick={() => setHistoryFilter("cancelled")}>Cancelled ({counts.cancelled})</button>
                  </>
                )}
              </div>
              <div className="queue-actions">
                {view === "queue" ? (
                  <>
                    {counts.pausable > 0 && <button className="clear" onClick={() => void api.pauseAll()}>Pause all</button>}
                    {counts.paused > 0 && <button className="clear" onClick={resumePaused}>Resume paused</button>}
                  </>
                ) : (
                  counts.done > 0 && <button className="clear danger" onClick={() => void clearHistory()}>Clear history</button>
                )}
              </div>
            </div>
            {(view === "queue" ? activeJobs.length : historyJobs.length) > 0 && (
              <div className="queue-search">
                <span aria-hidden="true">⌕</span>
                <input
                  type="search"
                  dir="auto"
                  value={queueQuery}
                  onChange={(event) => setQueueQuery(event.currentTarget.value)}
                  placeholder={view === "history" ? "Search download history" : "Search active downloads"}
                  aria-label={view === "history" ? "Search download history" : "Search download queue"}
                />
                {queueQuery && (
                  <button type="button" onClick={() => setQueueQuery("")} aria-label="Clear search">Clear</button>
                )}
              </div>
            )}
            {view === "queue" && counts.queued > 1 && (
              <p className="queue-reorder-hint">
                Drag queued downloads to reorder them, or use their move buttons.
              </p>
            )}
            <p className="sr-only" aria-live="polite" aria-atomic="true">
              {reorderAnnouncement}
            </p>
            {queueActionError && (
              <p className="queue-action-error" role="alert">{queueActionError}</p>
            )}
            {view === "queue" && counts.recovered > 0 && (
              <div className="recovery-notice" role="status">
                <div>
                  <strong>{counts.recovered} interrupted download{counts.recovered === 1 ? "" : "s"} recovered</strong>
                  <span>Partial files are preserved and yt-dlp will continue them when resumed.</span>
                </div>
                <button onClick={resumePaused}>Resume recovered</button>
              </div>
            )}
            {filtered.length === 0 ? (
              <div className="empty">
                {view === "history" ? (
                  historyJobs.length === 0 ? "Finished downloads will appear here." : "No history matches these filters."
                ) : activeJobs.length === 0 ? (
                  <>No active downloads. Switch to <button className="link" onClick={() => setView("download")}>Download</button> to add one.</>
                ) : "No downloads match these filters."
                }
              </div>
            ) : (
              <div className="list">
                {filtered.map((job, index) => {
                  const queuedIndex = queuedIds.indexOf(job.id);
                  const canDrag =
                    view === "queue" &&
                    job.state === "queued" &&
                    job.queuePosition !== null;
                  const showDay =
                    view === "history" &&
                    (index === 0 ||
                      historyDayKey(filtered[index - 1]) !== historyDayKey(job));
                  return (
                    <Fragment key={job.id}>
                      {showDay && (
                        <h3 className="history-day">{historyDayLabel(job)}</h3>
                      )}
                      <div
                        className={`queue-job-shell${canDrag ? " reorderable" : ""}${draggingJobId === job.id ? " dragging" : ""}`}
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
                          onDownloadAgain={view === "history" ? setOptionsJob : undefined}
                          onMoveUp={canDrag && queuedIndex > 0 ? () => moveQueuedJob(job.id, -1) : undefined}
                          onMoveDown={canDrag && queuedIndex < queuedIds.length - 1 ? () => moveQueuedJob(job.id, 1) : undefined}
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
