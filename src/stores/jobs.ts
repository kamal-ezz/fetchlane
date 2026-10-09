import { api, events, type StateEvt } from "@/lib/api";
import { isTerminal, type Job, type Progress } from "@/lib/types";
import { createStore } from "@/stores/store";

export const historyRevision = createStore(0);
export function invalidateHistory(): void {
  historyRevision.update((value) => value + 1);
}

const HISTORY_REFRESH_INTERVAL_MS = 300;
let historyRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let historyRefreshQueued = false;

// A playlist finishes one job after another. Reload history right away for
// the first, then at most once per interval while more keep finishing.
function scheduleHistoryRefresh(): void {
  if (historyRefreshTimer) {
    historyRefreshQueued = true;
    return;
  }
  invalidateHistory();
  historyRefreshTimer = setTimeout(() => {
    historyRefreshTimer = null;
    if (!historyRefreshQueued) return;
    historyRefreshQueued = false;
    scheduleHistoryRefresh();
  }, HISTORY_REFRESH_INTERVAL_MS);
}

export const jobs = createStore<Map<string, Job>>(new Map());

export const jobProgress = createStore<Map<string, Progress>>(new Map());

export const jobLogs = createStore<Map<string, string[]>>(new Map());

const LOG_TAIL_MAX = 200;

let initPromise: Promise<void> | null = null;

export function initJobs(): Promise<void> {
  if (!initPromise) {
    initPromise = initialize().catch((error: unknown) => {
      initPromise = null;
      throw error;
    });
  }
  return initPromise;
}

function patchJob(id: string, patch: Partial<Job> | ((job: Job) => Job)): void {
  let touchedHistory = false;
  let terminal = false;
  jobs.update((current) => {
    const job = current.get(id);
    if (!job) {
      touchedHistory = true;
      return current;
    }
    const updated =
      typeof patch === "function" ? patch(job) : { ...job, ...patch };
    terminal = isTerminal(updated.state);
    touchedHistory = isTerminal(job.state) || terminal;
    const next = new Map(current);
    if (isTerminal(updated.state)) next.delete(id);
    else next.set(id, updated);
    return next;
  });
  if (touchedHistory) {
    scheduleHistoryRefresh();
    if (terminal) deleteLiveJobs(new Set([id]));
  }
}

export function applyJobState(job: Job, event: StateEvt): Job {
  return {
    ...job,
    state: event.state,
    error: event.error,
    outputFile: event.outputFile,
    queuePosition: event.queuePosition,
    finishedAt: event.finishedAt,
  };
}

function applyQueuePositions(
  positions: ReadonlyArray<[string, number | null]>,
): void {
  jobs.update((current) => {
    let next: Map<string, Job> | null = null;
    for (const [id, queuePosition] of positions) {
      const job = current.get(id);
      if (!job || job.queuePosition === queuePosition) continue;
      next ??= new Map(current);
      next.set(id, { ...job, queuePosition });
    }
    return next ?? current;
  });
}

function appendLogs(linesByJob: ReadonlyMap<string, readonly string[]>): void {
  jobLogs.update((current) => {
    let next: Map<string, string[]> | null = null;
    for (const [id, lines] of linesByJob) {
      const existing = current.get(id);
      if (!existing || !lines.length) continue;
      next ??= new Map(current);
      next.set(id, [...existing, ...lines].slice(-LOG_TAIL_MAX));
    }
    return next ?? current;
  });
}

async function initialize(): Promise<void> {
  const buffered: Array<() => void> = [];
  let snapshotApplied = false;
  const afterSnapshot = (apply: () => void) => {
    if (snapshotApplied) apply();
    else buffered.push(apply);
  };

  const unlisten: Array<() => void> = [];
  // Progress and log lines are applied once per frame, so several running
  // jobs cost one store update per frame instead of one per event. While the
  // window is hidden no frames run and they wait until it is shown again.
  const pendingProgress = new Map<string, Progress>();
  const pendingLogs = new Map<string, string[]>();
  let rendererVisible = document.visibilityState !== "hidden";
  let flushScheduled = false;
  const flushLiveUpdates = () => {
    flushScheduled = false;
    if (pendingProgress.size) {
      jobProgress.update((current) => {
        let next: Map<string, Progress> | null = null;
        for (const [id, progress] of pendingProgress) {
          if (!current.has(id)) continue;
          next ??= new Map(current);
          next.set(id, progress);
        }
        return next ?? current;
      });
      pendingProgress.clear();
    }
    if (pendingLogs.size) {
      appendLogs(pendingLogs);
      pendingLogs.clear();
    }
  };
  const scheduleLiveUpdates = () => {
    if (!rendererVisible || flushScheduled) return;
    flushScheduled = true;
    requestAnimationFrame(flushLiveUpdates);
  };
  const onVisibilityChange = () => {
    rendererVisible = document.visibilityState !== "hidden";
    if (rendererVisible) flushLiveUpdates();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  try {
    unlisten.push(
      events.onAdded(({ jobs: added }) =>
        afterSnapshot(() => {
          // The added job's log tail already includes any buffered lines.
          for (const job of added) {
            pendingProgress.delete(job.id);
            pendingLogs.delete(job.id);
          }
          addJobs(added);
        }),
      ),
    );
    unlisten.push(
      events.onProgress(({ id, progress }) => {
        afterSnapshot(() => {
          pendingProgress.set(id, progress);
          scheduleLiveUpdates();
        });
      }),
    );
    unlisten.push(
      events.onState(
        ({ id, state, error, outputFile, queuePosition, finishedAt }) => {
          afterSnapshot(() =>
            patchJob(id, (job) =>
              applyJobState(job, {
                id,
                state,
                error,
                outputFile,
                queuePosition,
                finishedAt,
              }),
            ),
          );
        },
      ),
    );
    unlisten.push(
      events.onPositions(({ positions }) =>
        afterSnapshot(() => applyQueuePositions(positions)),
      ),
    );
    unlisten.push(
      events.onLog(({ logs }) => {
        afterSnapshot(() => {
          for (const { id, lines } of logs) {
            const pending = pendingLogs.get(id) ?? [];
            pending.push(...lines);
            if (pending.length > LOG_TAIL_MAX) {
              pending.splice(0, pending.length - LOG_TAIL_MAX);
            }
            pendingLogs.set(id, pending);
          }
          scheduleLiveUpdates();
        });
      }),
    );

    const list = await api.listJobs();
    jobs.set(
      new Map(
        list
          .filter((job) => !isTerminal(job.state))
          .map((job) => [job.id, job]),
      ),
    );
    jobProgress.set(new Map(list.map((job) => [job.id, job.progress])));
    jobLogs.set(new Map(list.map((job) => [job.id, job.logTail])));
    invalidateHistory();
    snapshotApplied = true;
    for (const apply of buffered) apply();
    buffered.length = 0;
  } catch (error) {
    for (const stopListening of unlisten) stopListening();
    document.removeEventListener("visibilitychange", onVisibilityChange);
    throw error;
  }
}

export async function removeJob(id: string): Promise<void> {
  await api.remove(id);
  jobs.update((current) => {
    if (!current.has(id)) return current;
    const next = new Map(current);
    next.delete(id);
    return next;
  });
  invalidateHistory();
  deleteLiveJobs(new Set([id]));
}

export async function reorderJobs(ids: string[]): Promise<string[]> {
  const orderedIds = await api.reorderQueue(ids);
  const positions = new Map(orderedIds.map((id, index) => [id, index]));
  jobs.update((current) => {
    const next = new Map(current);
    for (const [id, position] of positions) {
      const job = next.get(id);
      if (job) next.set(id, { ...job, queuePosition: position });
    }
    return next;
  });
  return orderedIds;
}

export async function clearTerminalHistory(): Promise<number> {
  const removed = await api.clearTerminalHistory();
  removeTerminalJobs(() => true);
  return removed;
}

export async function applyHistoryRetention(
  days: 0 | 7 | 30 | 90 | 180 | 365,
): Promise<void> {
  await api.setHistoryRetention(days);
  if (days === 0) return;
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  removeTerminalJobs(
    (job) => job.finishedAt !== null && job.finishedAt < cutoff,
  );
}

function removeTerminalJobs(shouldRemove: (job: Job) => boolean): void {
  const removed = new Set<string>();
  jobs.update((current) => {
    const next = new Map(current);
    for (const [id, job] of next) {
      if (isTerminal(job.state) && shouldRemove(job)) {
        removed.add(id);
        next.delete(id);
      }
    }
    return next;
  });
  deleteLiveJobs(removed);
  invalidateHistory();
}

function addJobs(added: readonly Job[]): void {
  // New jobs are unfinished and not in history. A retried history job is the
  // exception: it moves from history back into the active list.
  if (added.some((job) => isTerminal(job.state))) scheduleHistoryRefresh();
  jobs.update((current) => {
    if (added.every((job) => current.has(job.id))) return current;
    const next = new Map(current);
    for (const job of added) next.set(job.id, job);
    return next;
  });
  jobProgress.update((current) => {
    const next = new Map(current);
    for (const job of added) next.set(job.id, job.progress);
    return next;
  });
  jobLogs.update((current) => {
    const next = new Map(current);
    for (const job of added) next.set(job.id, job.logTail);
    return next;
  });
}

function deleteLiveJobs(ids: ReadonlySet<string>): void {
  if (!ids.size) return;
  jobProgress.update((current) => {
    const next = new Map(current);
    for (const id of ids) next.delete(id);
    return next;
  });
  jobLogs.update((current) => {
    const next = new Map(current);
    for (const id of ids) next.delete(id);
    return next;
  });
}
