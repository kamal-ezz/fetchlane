import { api, type StateEvt } from "@/lib/api";
import { isTerminal, type Job, type Progress } from "@/lib/types";
import { createStore } from "@/stores/store";

export const historyRevision = createStore(0);
export function invalidateHistory(): void {
  historyRevision.replace((value) => value + 1);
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

function patchJob(id: string, patch: (job: Job) => Job): void {
  let touchedHistory = false;
  let terminal = false;
  jobs.replace((current) => {
    const job = current.get(id);
    if (!job) {
      touchedHistory = true;
      return current;
    }
    const updated = patch(job);
    terminal = isTerminal(updated.state);
    touchedHistory = isTerminal(job.state) || terminal;
    return terminal ? without(current, id) : new Map(current).set(id, updated);
  });
  if (touchedHistory) {
    scheduleHistoryRefresh();
    if (terminal) deleteLiveJob(id);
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
  jobs.replace((current) =>
    withEntries(
      current,
      positions.flatMap(([id, queuePosition]) => {
        const job = current.get(id);
        const unchanged = !job || job.queuePosition === queuePosition;
        return unchanged ? [] : [[id, { ...job, queuePosition }] as const];
      }),
    ),
  );
}

function setProgress(updates: ReadonlyMap<string, Progress>): void {
  jobProgress.replace((current) =>
    withEntries(
      current,
      [...updates].filter(([id]) => current.has(id)),
    ),
  );
}

function appendLogs(linesByJob: ReadonlyMap<string, readonly string[]>): void {
  jobLogs.replace((current) =>
    withEntries(
      current,
      [...linesByJob].flatMap(([id, lines]) => {
        const existing = current.get(id);
        return !existing || !lines.length
          ? []
          : [[id, [...existing, ...lines].slice(-LOG_TAIL_MAX)] as const];
      }),
    ),
  );
}

// A copy of the map with the entries set, or the map itself if there are
// none, so subscribers only hear about real changes.
function withEntries<V>(
  current: Map<string, V>,
  entries: ReadonlyArray<readonly [string, V]>,
): Map<string, V> {
  if (!entries.length) return current;
  const next = new Map(current);
  for (const [key, value] of entries) next.set(key, value);
  return next;
}

// Adds log lines for jobs the store knows to the buffer, keeping the tail.
function bufferLogs(
  pending: Map<string, string[]>,
  logs: ReadonlyArray<{ id: string; lines: string[] }>,
): void {
  for (const { id, lines } of logs) {
    if (!jobLogs.getState().has(id)) continue;
    const buffered = pending.get(id) ?? [];
    buffered.push(...lines);
    if (buffered.length > LOG_TAIL_MAX)
      buffered.splice(0, buffered.length - LOG_TAIL_MAX);
    pending.set(id, buffered);
  }
}

async function initialize(): Promise<void> {
  const buffered: Array<() => void> = [];
  let snapshotApplied = false;
  const afterSnapshot = (apply: () => void) => {
    if (!snapshotApplied) {
      buffered.push(apply);
      return;
    }
    apply();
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
      setProgress(pendingProgress);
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
  const dropPending = (id: string) => {
    pendingProgress.delete(id);
    pendingLogs.delete(id);
  };

  // Events that arrive before the first job list are applied after it.
  const listen = <T>(
    subscribe: (callback: (event: T) => void) => () => void,
    handle: (event: T) => void,
  ) => {
    unlisten.push(subscribe((event) => afterSnapshot(() => handle(event))));
  };
  const onAdded = ({ jobs: added }: { jobs: Job[] }) => {
    // The added job's log tail already includes any buffered lines.
    for (const job of added) dropPending(job.id);
    addJobs(added);
  };
  const onProgress = ({ id, progress }: { id: string; progress: Progress }) => {
    if (!jobProgress.getState().has(id)) return;
    pendingProgress.set(id, progress);
    scheduleLiveUpdates();
  };
  const onState = (event: StateEvt) => {
    if (isTerminal(event.state)) dropPending(event.id);
    patchJob(event.id, (job) => applyJobState(job, event));
  };
  const onLog = ({
    logs,
  }: {
    logs: Array<{ id: string; lines: string[] }>;
  }) => {
    bufferLogs(pendingLogs, logs);
    scheduleLiveUpdates();
  };

  document.addEventListener("visibilitychange", onVisibilityChange);
  try {
    listen(api.onJobsAdded, onAdded);
    listen(api.onJobProgress, onProgress);
    listen(api.onJobState, onState);
    listen(api.onJobPositions, ({ positions }) =>
      applyQueuePositions(positions),
    );
    listen(api.onJobLog, onLog);

    const list = await api.listJobs();
    jobs.replace(
      new Map(
        list
          .filter((job) => !isTerminal(job.state))
          .map((job) => [job.id, job]),
      ),
    );
    jobProgress.replace(new Map(list.map((job) => [job.id, job.progress])));
    jobLogs.replace(new Map(list.map((job) => [job.id, job.logTail])));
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
  jobs.replace((current) => without(current, id));
  invalidateHistory();
  deleteLiveJob(id);
}

export async function reorderJobs(ids: string[]): Promise<string[]> {
  const orderedIds = await api.reorderQueue(ids);
  applyQueuePositions(orderedIds.map((id, index) => [id, index]));
  return orderedIds;
}

export async function clearTerminalHistory(): Promise<number> {
  try {
    return await api.clearTerminalHistory();
  } finally {
    invalidateHistory();
  }
}

function addJobs(added: readonly Job[]): void {
  // New jobs are unfinished and not in history. A retried history job is the
  // exception: it moves from history back into the active list.
  if (added.some((job) => isTerminal(job.state))) scheduleHistoryRefresh();
  jobs.replace((current) => {
    if (added.every((job) => current.has(job.id))) return current;
    const next = new Map(current);
    for (const job of added) next.set(job.id, job);
    return next;
  });
  jobProgress.replace((current) => {
    const next = new Map(current);
    for (const job of added) next.set(job.id, job.progress);
    return next;
  });
  jobLogs.replace((current) => {
    const next = new Map(current);
    for (const job of added) next.set(job.id, job.logTail);
    return next;
  });
}

function deleteLiveJob(id: string): void {
  jobProgress.replace((current) => without(current, id));
  jobLogs.replace((current) => without(current, id));
}

// A copy of the map without the key, or the map itself if it has none.
function without<V>(current: Map<string, V>, id: string): Map<string, V> {
  if (!current.has(id)) return current;
  const next = new Map(current);
  next.delete(id);
  return next;
}
