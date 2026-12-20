import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useHistory } from "@/features/history/use-history";
import QueueNotice from "./QueueNotice";
import { useDownloadShortcuts } from "./use-download-shortcuts";
import RuntimeStatus from "./RuntimeStatus";
import BulkActions from "./BulkActions";
import { useBulkActions } from "./use-bulk-actions";
import AppHeader, { type AppView } from "@/components/AppHeader";
import DownloadView from "@/features/downloads/DownloadView";

import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { api } from "@/lib/api";
import { clearTerminalHistory, jobs } from "@/stores/jobs";
import { incognitoMode } from "@/stores/settings";
import { useStore } from "zustand";
import { errorMessage } from "@/lib/errors";
import type { Job } from "@/lib/types";
import { useDesktopWindow } from "@/app/use-desktop-window";
import { WorkspaceSearch, WorkspaceToolbar } from "@/app/WorkspaceToolbar";
import { useQueueReorder } from "@/app/use-queue-reorder";
import { useDuplicateDownloadPrompt } from "@/lib/duplicate-download";
import {
  PAGE_SIZE,
  countJobs,
  jobSectionKey,
  orderedActiveJobs,
  type JobFilter,
} from "@/app/job-workspace-model";

import { filterJobsByQuery } from "@shared/job-search";
import { useClampedPage } from "@/app/use-clamped-page";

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
  const incognito = useStore(incognitoMode);
  const [showSettings, setShowSettings] = useState(false);
  const prepareSettingsToQuit = useRef<(() => Promise<boolean>) | null>(null);
  const [showBatchImport, setShowBatchImport] = useState(false);
  const [optionsJob, setOptionsJob] = useState<Job | null>(null);
  const [filter, setFilter] = useState<JobFilter>("all");
  const [queueQuery, setQueueQuery] = useState("");
  const [queueActionError, setQueueActionError] = useState<string | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [view, setViewState] = useState<AppView>(() => {
    return localStorage.getItem(VIEW_KEY) === "downloads"
      ? "downloads"
      : "download";
  });

  useEffect(() => {
    const unsubscribe = api.onPrepareQuit(async (id) => {
      const allow = await (
        prepareSettingsToQuit.current?.() ?? Promise.resolve(true)
      ).catch(() => false);
      await api.completeQuitGuard(id, allow);
    });
    void api.setQuitGuardReady();
    return unsubscribe;
  }, []);

  function setView(next: AppView) {
    setViewState(next);
    setQueueActionError(null);
    localStorage.setItem(VIEW_KEY, next);
  }

  const historyPage = useHistory(queueQuery);
  const history = filter === "active" ? [] : historyPage.jobs;
  const historyLoading = filter !== "active" && historyPage.loading;
  const activeJobs = useMemo(() => orderedActiveJobs(jobMap), [jobMap]);
  const filteredActive = useMemo(
    () =>
      filter === "finished" ? [] : filterJobsByQuery(activeJobs, queueQuery),
    [activeJobs, filter, queueQuery],
  );
  const [activePage, setActivePage] = useClampedPage(filteredActive.length);
  const hasMatches = filteredActive.length + history.length > 0;
  const visibleActive = filteredActive.slice(
    activePage * PAGE_SIZE,
    (activePage + 1) * PAGE_SIZE,
  );
  const bulk = useBulkActions([...visibleActive, ...history]);
  const counts = useMemo(
    () => countJobs(activeJobs, historyPage.total),
    [activeJobs, historyPage.total],
  );
  const queuedIds = useMemo(
    () =>
      activeJobs
        .filter((job) => job.state === "queued" && job.queuePosition !== null)
        .map((job) => job.id),
    [activeJobs],
  );
  const reorder = useQueueReorder(queuedIds, jobMap, setQueueActionError);

  async function runQueueAction(action: () => Promise<unknown>) {
    setQueueActionError(null);
    try {
      await action();
    } catch (error) {
      setQueueActionError(errorMessage(error));
    }
  }

  function clearHistory() {
    setConfirmClearHistory(false);
    return runQueueAction(() => clearTerminalHistory());
  }

  const pauseAll = () => runQueueAction(() => api.pauseAll());

  useDownloadShortcuts(setView, pauseAll);

  const resumePaused = () =>
    runQueueAction(() =>
      Promise.all(
        activeJobs
          .filter((job) => job.state === "paused")
          .map((job) => api.resume(job.id)),
      ),
    );

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <AppHeader
        platform={platform}
        isMaximized={isMaximized}
        view={view}
        activeCount={counts.active}
        incognito={incognito}
        onViewChange={setView}
        onToggleIncognito={() => incognitoMode.replace(!incognito)}
        onOpenSettings={() => setShowSettings(true)}
      />

      <main className="mx-auto min-h-0 w-full max-w-[960px] flex-1 overflow-y-auto px-5 py-6 sm:px-8 sm:py-8">
        <RuntimeStatus />
        <QueueNotice
          onView={
            view === "download"
              ? () => {
                  setFilter("all");
                  setQueueQuery("");
                  setActivePage(0);
                  bulk.clear();
                  setView("downloads");
                }
              : undefined
          }
        />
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
          <DownloadView onOpenBatchImport={() => setShowBatchImport(true)} />
        ) : (
          <section className="mt-0" aria-label="Downloads">
            <h1 className="mb-6 text-display font-semibold tracking-tight">
              Downloads
            </h1>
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
            {hasMatches && <BulkActions bulk={bulk} />}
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
            {historyPage.error && (
              <Alert variant="danger">
                <AlertDescription>{historyPage.error}</AlertDescription>
                <Button onClick={historyPage.retry}>
                  Retry loading history
                </Button>
              </Alert>
            )}
            {!hasMatches && !historyLoading ? (
              <div className="px-4 py-6 text-center text-muted">
                <EmptyWorkspace
                  hasJobs={activeJobs.length + historyPage.total > 0}
                  onShowDownload={() => setView("download")}
                />
              </div>
            ) : (
              <Suspense
                fallback={
                  <div className="px-4 py-8 text-center text-muted">
                    Loading downloads…
                  </div>
                }
              >
                <JobTable
                  jobs={visibleActive}
                  page={activePage}
                  total={filteredActive.length}
                  onPageChange={(page) => {
                    bulk.clear();
                    setActivePage(page);
                  }}
                  renderRow={(job, index) => (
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
                      sectionLabel={index === 0}
                    />
                  )}
                />
                {filter !== "active" &&
                  (historyLoading ? (
                    <p role="status">Loading history…</p>
                  ) : (
                    <JobTable
                      jobs={history}
                      page={historyPage.page}
                      total={historyPage.matched}
                      onPageChange={(page) => {
                        bulk.clear();
                        historyPage.setPage(page);
                      }}
                      renderRow={(job, index) => (
                        <JobRow
                          key={job.id}
                          job={job}
                          reorder={reorder}
                          draggable={false}
                          selected={bulk.selected.has(job.id)}
                          selectionDisabled={bulk.busy}
                          onSelect={(checked) => bulk.toggle(job.id, checked)}
                          sectionLabel={
                            index === 0 ||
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
          <SettingsModal
            onClose={() => setShowSettings(false)}
            prepareToQuit={prepareSettingsToQuit}
          />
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
