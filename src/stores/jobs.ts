import { api, events, type StateEvt } from "@/lib/api";
import { historyJobs as selectHistoryJobs } from "@/app/job-workspace-model";
import { isTerminal, type Job, type JobSpec } from "@/lib/types";
import { createStore } from "@/stores/store";

export const jobs = createStore<Map<string, Job>>(new Map());

export const historyJobs = createStore<Job[]>([]);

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
    spec:
      event.downloadEngine === undefined
        ? {
            ...job.spec,
            requestContext: event.requestContext ?? undefined,
          }
        : {
            ...job.spec,
            downloadEngine: event.downloadEngine,
            requestContext: event.requestContext ?? undefined,
          },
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

async function initialize(): Promise<void> {
  const buffered: Array<() => void> = [];
  let snapshotApplied = false;
  const afterSnapshot = (apply: () => void) => {
    if (snapshotApplied) apply();
    else buffered.push(apply);
  };

  const unlisten: Array<() => void> = [];
  try {
    unlisten.push(
      events.onProgress(({ id, progress }) =>
        afterSnapshot(() => patchJob(id, { progress })),
      ),
    );
    unlisten.push(
      events.onState(
        ({
          id,
          state,
          error,
          outputFile,
          queuePosition,
          finishedAt,
          downloadEngine,
          requestContext,
        }) => {
          afterSnapshot(() =>
            patchJob(id, (job) =>
              applyJobState(job, {
                id,
                state,
                error,
                outputFile,
                queuePosition,
                finishedAt,
                downloadEngine,
                requestContext,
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
        afterSnapshot(() =>
          patchJob(id, (job) => ({
            ...job,
            logTail: [...job.logTail.slice(-199), line],
          })),
        );
      }),
    );

    const list = await api.listJobs();
    jobs.set(new Map(list.map((job) => [job.id, job])));
    refreshHistory();
    snapshotApplied = true;
    for (const apply of buffered) apply();
    buffered.length = 0;
  } catch (error) {
    for (const stopListening of unlisten) stopListening();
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
  jobs.update((current) => {
    const next = new Map(current);
    for (const [id, job] of next) {
      if (isTerminal(job.state) && shouldRemove(job)) {
        next.delete(id);
      }
    }
    return next;
  });
  refreshHistory();
}

export function addQueuedJob(id: string, spec: JobSpec): void {
  jobs.update((current) => {
    const next = new Map(current);
    const queuePosition = [...current.values()].filter(
      (job) => job.state === "queued" && job.queuePosition !== null,
    ).length;
    next.set(id, {
      id,
      spec,
      state: "queued",
      progress: {
        downloadedBytes: null,
        totalBytes: null,
        totalBytesEstimate: null,
        speedBps: null,
        etaSeconds: null,
        percent: null,
      },
      error: null,
      logTail: [],
      outputFile: null,
      queuePosition,
      createdAt: Date.now(),
      finishedAt: null,
    });
    return next;
  });
}
