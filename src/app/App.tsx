import { lazy, Suspense, useMemo, useState } from "react";
import { useHistory } from "@/features/history/use-history";
import RuntimeStatus from "./RuntimeStatus";
import BulkActions from "./BulkActions";
import { useBulkActions } from "./use-bulk-actions";
import AppHeader from "@/components/AppHeader";
import DownloadView from "@/features/downloads/DownloadView";

const JobRow = lazy(() => import("@/features/queue/JobRow"));
const JobTable = lazy(() => import("@/features/queue/JobTable"));
const ClearHistoryDialog = lazy(
  () => import("@/features/history/ClearHistoryDialog"),
);
const SettingsModal = lazy(() => import("@/features/settings/SettingsModal"));
const BatchImportModal = lazy(
  () => import("@/features/downloads/BatchImportModal"),
);
const JobOptionsModal = lazy(
  () => import("@/features/downloads/JobOptionsModal"),
);
const DuplicateDownloadDialog = lazy(
  () => import("@/features/downloads/DuplicateDownloadDialog"),
);
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { api } from "@/lib/api";
import { clearTerminalHistory, jobs } from "@/stores/jobs";
import { useStore } from "@/stores/store";
import { errorMessage } from "@/lib/errors";
import { isTerminal, type Job } from "@/lib/types";
import { useDesktopWindow } from "@/app/use-desktop-window";
import PrimaryNavigation, { type AppView } from "@/app/PrimaryNavigation";
import { WorkspaceSearch, WorkspaceToolbar } from "@/app/WorkspaceToolbar";
import { useQueueReorder } from "@/app/use-queue-reorder";
import { useDuplicateDownloadPrompt } from "@/lib/duplicate-download";
import {
  activeJobs as selectActiveJobs,
  countJobs,
  filterJobs,
  jobSectionKey,
  orderJobs,
  queuedJobIds,
  type JobFilter,
} from "@/app/job-workspace-model";

const VIEW_KEY = "fetchlane-view";

function EmptyWorkspace({
  hasJobs,
  onShowDownload,
}: {
  hasJobs: boolean;
  onShowDownload: () => void;
}) {
  if (hasJobs) return "No downloads match these filters.";
  return (
    <>
      No downloads yet. Start a{" "}
      <Button
        variant="link"
        className="h-auto p-0 text-accent underline"
        onClick={onShowDownload}
      >
        new download
      </Button>
      .
    </>
  );
}

export default function App() {
  const jobMap = useStore(jobs);
  const duplicatePrompt = useDuplicateDownloadPrompt();
  const { isMaximized, platform, startupError } = useDesktopWindow();
  const [showSettings, setShowSettings] = useState(false);
  const [showBatchImport, setShowBatchImport] = useState(false);
  const [optionsJob, setOptionsJob] = useState<Job | null>(null);
  const [filter, setFilter] = useState<JobFilter>("all");
  const [queueQuery, setQueueQuery] = useState("");
  const [queueActionError, setQueueActionError] = useState<string | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [view, setViewState] = useState<AppView>(() => {
    const storedView = localStorage.getItem(VIEW_KEY);
    if (storedView === "download") return storedView;
    // "queue" and "history" were separate views before they merged.
    return storedView === "downloads" ||
      storedView === "queue" ||
      storedView === "history"
      ? "downloads"
      : "download";
  });

  function setView(next: AppView) {
    setViewState(next);
    setQueueActionError(null);
    localStorage.setItem(VIEW_KEY, next);
  }

  const historyPage = useHistory(queueQuery);
  const history = historyPage.jobs;
  const ordered = useMemo(() => orderJobs(jobMap), [jobMap]);
  const activeJobs = useMemo(() => selectActiveJobs(ordered), [ordered]);
  const filtered = useMemo(
    () =>
      filterJobs({
        active: activeJobs,
        history,
        filter,
        query: queueQuery,
      }),
    [activeJobs, filter, history, queueQuery],
  );
  const [activePage, setActivePage] = useState(0);
  const filteredActive = filtered.filter((job) => !isTerminal(job.state));
  const visibleActive = filteredActive.slice(
    activePage * 25,
    (activePage + 1) * 25,
  );
  const bulk = useBulkActions([
    ...visibleActive,
    ...(filter === "active" ? [] : history),
  ]);
  const counts = useMemo(
    () => ({ ...countJobs(activeJobs, []), done: historyPage.total }),
    [activeJobs, historyPage.total],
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
        onChange={setView}
      />

      <main className="mx-auto min-h-0 w-full max-w-[900px] flex-1 overflow-y-auto p-5">
        <RuntimeStatus />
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
            onShowDownloads={() => setView("downloads")}
          />
        ) : (
          <section className="mt-0" aria-label="Downloads">
            <WorkspaceToolbar
              filter={filter}
              counts={counts}
              onFilterChange={(next) => {
                bulk.clear();
                setActivePage(0);
                setFilter(next);
              }}
              onPauseAll={() => void pauseAll()}
              onResumePaused={() => void resumePaused()}
              onClearHistory={() => setConfirmClearHistory(true)}
            />
            {activeJobs.length + historyPage.total > 0 && (
              <WorkspaceSearch
                value={queueQuery}
                onChange={(next) => {
                  bulk.clear();
                  setActivePage(0);
                  setQueueQuery(next);
                }}
              />
            )}
            {filtered.length > 0 && <BulkActions bulk={bulk} />}
            {counts.queued > 1 && (
              <p className="mt-[-0.25rem] mb-[0.7rem] text-mini text-muted">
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
            {counts.recovered > 0 && (
              <Alert
                variant="warn"
                layout="split"
                role="status"
                className="my-3"
              >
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
                  className="flex-none border-edge-warn font-semibold"
                  onClick={() => void resumePaused()}
                >
                  Resume recovered
                </Button>
              </Alert>
            )}
            {historyPage.error && (
              <Alert variant="danger">
                <AlertDescription>{historyPage.error}</AlertDescription>
                <Button onClick={historyPage.retry}>
                  Retry loading history
                </Button>
              </Alert>
            )}
            {filtered.length === 0 && !historyPage.loading ? (
              <div className="px-4 py-12 text-center text-muted">
                <EmptyWorkspace
                  hasJobs={activeJobs.length + historyPage.total > 0}
                  onShowDownload={() => setView("download")}
                />
              </div>
            ) : (
              <Suspense
                fallback={
                  <div className="px-4 py-12 text-center text-muted">
                    Loading downloads…
                  </div>
                }
              >
                <JobTable
                  jobs={visibleActive}
                  serverPagination={{
                    page: activePage,
                    total: filteredActive.length,
                    onPageChange: (page) => {
                      bulk.clear();
                      setActivePage(page);
                    },
                  }}
                  paginationKey={`${filter}:${queueQuery}`}
                  renderRow={(job, index, firstOnPage) => (
                    <JobRow
                      key={job.id}
                      job={job}
                      selected={bulk.selected.has(job.id)}
                      selectionDisabled={bulk.busy}
                      onSelect={(checked) => bulk.toggle(job.id, checked)}
                      reorder={reorder}
                      draggable={
                        job.state === "queued" && job.queuePosition !== null
                      }
                      sectionLabel={firstOnPage || index === 0}
                      onDownloadAgain={
                        isTerminal(job.state) ? setOptionsJob : undefined
                      }
                    />
                  )}
                />
                {filter !== "active" &&
                  (historyPage.loading ? (
                    <p role="status">Loading history…</p>
                  ) : (
                    <JobTable
                      jobs={history}
                      paginationKey={queueQuery}
                      serverPagination={{
                        page: historyPage.page,
                        total: historyPage.matched,
                        onPageChange: (page) => {
                          bulk.clear();
                          historyPage.setPage(page);
                        },
                      }}
                      renderRow={(job, index, firstOnPage) => (
                        <JobRow
                          key={job.id}
                          job={job}
                          reorder={reorder}
                          draggable={false}
                          selected={bulk.selected.has(job.id)}
                          selectionDisabled={bulk.busy}
                          onSelect={(checked) => bulk.toggle(job.id, checked)}
                          sectionLabel={
                            firstOnPage ||
                            jobSectionKey(history[index - 1]) !==
                              jobSectionKey(job)
                          }
                          onDownloadAgain={setOptionsJob}
                        />
                      )}
                    />
                  ))}
              </Suspense>
            )}
          </section>
        )}
      </main>

      <Suspense fallback={null}>
        {duplicatePrompt && <DuplicateDownloadDialog />}
        {confirmClearHistory && (
          <ClearHistoryDialog
            count={counts.done}
            onCancel={() => setConfirmClearHistory(false)}
            onConfirm={() => void clearHistory()}
          />
        )}
        {showSettings && (
          <SettingsModal onClose={() => setShowSettings(false)} />
        )}
        {showBatchImport && (
          <BatchImportModal
            onClose={() => setShowBatchImport(false)}
            onQueued={() => setView("downloads")}
          />
        )}
        {optionsJob && (
          <JobOptionsModal
            job={optionsJob}
            onClose={() => setOptionsJob(null)}
            onQueued={() => setView("downloads")}
          />
        )}
      </Suspense>
    </div>
  );
}
