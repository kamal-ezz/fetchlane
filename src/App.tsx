import { useEffect, useMemo, useState } from "react";
import UrlBar from "./components/UrlBar";
import ProbeView from "./components/ProbeView";
import QueueItem from "./components/QueueItem";
import SettingsModal from "./components/SettingsModal";
import { api, events, type UnlistenFn } from "./lib/api";
import {
  jobs,
  initJobs,
  settings,
  initSettings,
  initYtdlpStatus,
  removeJob,
  platform as platformStore,
  useStore,
  ytdlpStatus,
} from "./lib/stores";
import type { ExtractionResult, JobState, ProbeResult } from "./lib/types";
import "./App.css";

const PROBE_KEY = "fetchlane-active-probe";
const VIEW_KEY = "fetchlane-view";
type View = "download" | "queue";
type Filter = "all" | "active" | "done";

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
  const [isMaximized, setIsMaximized] = useState(false);
  const [platform, setPlatform] = useState<NodeJS.Platform>("linux");
  const [probe, setProbeState] = useState<ExtractionResult | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setViewState] = useState<View>("download");
  const isMac = platform === "darwin";

  useEffect(() => {
    let cancelled = false;
    let unlisten: UnlistenFn | undefined;

    void (async () => {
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
      if (storedView === "download" || storedView === "queue") {
        setViewState(storedView);
      }

      const nextPlatform = await api.windowPlatform();
      if (cancelled) return;
      setPlatform(nextPlatform);
      platformStore.set(nextPlatform);
      setIsMaximized(await api.windowIsMaximized());
      if (cancelled) return;
      unlisten = events.onMaximized(setIsMaximized);
    })();

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  function setView(next: View) {
    setViewState(next);
    localStorage.setItem(VIEW_KEY, next);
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
    return [...jobMap.values()].sort(
      (a, b) => order.indexOf(a.state) - order.indexOf(b.state),
    );
  }, [jobMap]);

  const filtered = useMemo(
    () =>
      ordered.filter((job) => {
        if (filter === "active") {
          return ["running", "pausing", "paused", "queued"].includes(job.state);
        }
        if (filter === "done") {
          return ["completed", "failed", "cancelled"].includes(job.state);
        }
        return true;
      }),
    [filter, ordered],
  );

  const counts = useMemo(
    () => ({
      active: ordered.filter((job) =>
        ["running", "pausing", "paused", "queued"].includes(job.state),
      ).length,
      pausable: ordered.filter((job) => ["running", "queued"].includes(job.state))
        .length,
      paused: ordered.filter((job) => job.state === "paused").length,
      done: ordered.filter((job) => job.state === "completed").length,
    }),
    [ordered],
  );

  function clearDone() {
    for (const job of ordered) {
      if (["completed", "failed", "cancelled"].includes(job.state)) {
        void removeJob(job.id);
      }
    }
  }

  function resumePaused() {
    for (const job of ordered) {
      if (job.state === "paused") void api.resume(job.id);
    }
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
            title={status.message ?? ytdlpLabel}
          >
            <span className="status-chip-label">{ytdlpLabel}</span>
            <span className="status-chip-meta">{ytdlpHint}</span>
          </button>
          {appSettings.outputDir && (
            <span className="dir" title={appSettings.outputDir}>📁 {appSettings.outputDir}</span>
          )}
          <button className="icon" onClick={() => setShowSettings(true)} title="Settings">⚙</button>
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

      <nav className="view-nav">
        <button className={`view-tab${view === "download" ? " active" : ""}`} onClick={() => setView("download")}>
          <span className="tab-icon" aria-hidden="true">⬇</span> Download
        </button>
        <button className={`view-tab${view === "queue" ? " active" : ""}`} onClick={() => setView("queue")}>
          <span className="tab-icon" aria-hidden="true">≡</span> Queue
          {counts.active > 0 ? (
            <span className="badge active-badge">{counts.active}</span>
          ) : ordered.length > 0 ? (
            <span className="badge">{ordered.length}</span>
          ) : null}
        </button>
      </nav>

      <main>
        {view === "download" ? (
          <>
            <UrlBar onProbe={setProbe} />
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
                <button className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>All ({ordered.length})</button>
                <button className={filter === "active" ? "active" : ""} onClick={() => setFilter("active")}>Active ({counts.active})</button>
                <button className={filter === "done" ? "active" : ""} onClick={() => setFilter("done")}>Done ({counts.done})</button>
              </div>
              <div className="queue-actions">
                {counts.done > 0 && <button className="clear" onClick={clearDone}>Clear finished</button>}
                {counts.pausable > 0 && <button className="clear" onClick={() => void api.pauseAll()}>Pause all</button>}
                {counts.paused > 0 && <button className="clear" onClick={resumePaused}>Resume paused</button>}
              </div>
            </div>
            {filtered.length === 0 ? (
              <div className="empty">
                {ordered.length === 0 ? (
                  <>No downloads yet. Switch to <button className="link" onClick={() => setView("download")}>Download</button> to add one.</>
                ) : "Nothing here."}
              </div>
            ) : (
              <div className="list">
                {filtered.map((job) => <QueueItem key={job.id} job={job} />)}
              </div>
            )}
          </section>
        )}
      </main>

      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
    </div>
  );
}
