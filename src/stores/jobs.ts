import { api, events, type StateEvt } from "@/lib/api";
import { historyJobs as selectHistoryJobs } from "@/app/job-workspace-model";
import { isTerminal, type Job, type Progress } from "@/lib/types";
import { createStore } from "@/stores/store";

export const jobs = createStore<Map<string, Job>>(new Map());

export const historyJobs = createStore<Job[]>([]);

export const jobProgress = createStore<Map<string, Progress>>(new Map());

export const jobLogs = createStore<Map<string, string[]>>(new Map());

function refreshHistory(): void {
  historyJobs.set(selectHistoryJobs(jobs.getSnapshot()));
}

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
  jobs.update((current) => {
    const job = current.get(id);
    if (!job) return current;
    const updated =
      typeof patch === "function" ? patch(job) : { ...job, ...patch };
    touchedHistory = isTerminal(job.state) || isTerminal(updated.state);
    const next = new Map(current);
    next.set(id, updated);
    return next;
  });
  if (touchedHistory) refreshHistory();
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

function applyProgress(id: string, progress: Progress): void {
  jobProgress.update((current) => {
    if (!current.has(id)) return current;
    const next = new Map(current);
    next.set(id, progress);
    return next;
  });
}

function appendLogs(linesByJob: ReadonlyMap<string, readonly string[]>): void {
  jobLogs.update((current) => {
    let next: Map<string, string[]> | null = null;
    for (const [id, lines] of linesByJob) {
      const existing = current.get(id);
      if (!existing || !lines.length) continue;
      next ??= new Map(current);
      next.set(id, [...existing, ...lines].slice(-200));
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
  const pendingProgress = new Map<string, Progress>();
  const pendingLogs = new Map<string, string[]>();
  let rendererVisible = document.visibilityState !== "hidden";
  const flushLiveUpdates = () => {
    if (pendingProgress.size) {
      jobProgress.update((current) => {
        const next = new Map(current);
        for (const [id, progress] of pendingProgress) {
          if (next.has(id)) next.set(id, progress);
        }
        return next;
      });
      pendingProgress.clear();
    }
    if (pendingLogs.size) {
      appendLogs(pendingLogs);
      pendingLogs.clear();
    }
  };
  const onVisibilityChange = () => {
    rendererVisible = document.visibilityState !== "hidden";
    if (rendererVisible) flushLiveUpdates();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  try {
    unlisten.push(
      events.onAdded(({ jobs: added }) => afterSnapshot(() => addJobs(added))),
    );
    unlisten.push(
      events.onProgress(({ id, progress }) => {
        afterSnapshot(() => {
          if (rendererVisible) applyProgress(id, progress);
          else pendingProgress.set(id, progress);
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
      events.onLog(({ id, line }) => {
        afterSnapshot(() => {
          if (rendererVisible) appendLogs(new Map([[id, [line]]]));
          else {
            const lines = pendingLogs.get(id) ?? [];
            lines.push(line);
            if (lines.length > 200) lines.splice(0, lines.length - 200);
            pendingLogs.set(id, lines);
          }
        });
      }),
    );

    const list = await api.listJobs();
    jobs.set(new Map(list.map((job) => [job.id, job])));
    jobProgress.set(new Map(list.map((job) => [job.id, job.progress])));
    jobLogs.set(new Map(list.map((job) => [job.id, job.logTail])));
    refreshHistory();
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
  let removedTerminal = false;
  jobs.update((current) => {
    const job = current.get(id);
    if (!job) return current;
    removedTerminal = isTerminal(job.state);
    const next = new Map(current);
    next.delete(id);
    return next;
  });
  if (removedTerminal) refreshHistory();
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
  refreshHistory();
}

function addJobs(added: readonly Job[]): void {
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
