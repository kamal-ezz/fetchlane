import type { Job, JobState } from "@/lib/types";
import type { AppView } from "@/app/PrimaryNavigation";

export type QueueFilter = "all" | "running" | "queued" | "paused";
export type HistoryFilter = "all" | "completed" | "failed" | "cancelled";

const ACTIVE_STATES: JobState[] = ["running", "pausing", "paused", "queued"];
const TERMINAL_STATES: JobState[] = ["completed", "failed", "cancelled"];
const STATE_ORDER: JobState[] = [...ACTIVE_STATES, ...TERMINAL_STATES];

export interface JobCounts {
  active: number;
  running: number;
  queued: number;
  pausable: number;
  paused: number;
  done: number;
  completed: number;
  failed: number;
  cancelled: number;
  recovered: number;
}

export function orderJobs(jobMap: ReadonlyMap<string, Job>): Job[] {
  return [...jobMap.values()].sort((a, b) => {
    const stateOrder = STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state);
    if (stateOrder !== 0) return stateOrder;
    if (a.state === "queued" && b.state === "queued") {
      return queuePosition(a) - queuePosition(b);
    }
    if (TERMINAL_STATES.includes(a.state) && TERMINAL_STATES.includes(b.state)) {
      return jobTime(b) - jobTime(a);
    }
    return a.createdAt - b.createdAt;
  });
}

export function activeJobs(ordered: readonly Job[]): Job[] {
  return ordered.filter((job) => ACTIVE_STATES.includes(job.state));
}

export function historyJobs(jobMap: ReadonlyMap<string, Job>): Job[] {
  return [...jobMap.values()]
    .filter((job) => TERMINAL_STATES.includes(job.state))
    .sort((a, b) => jobTime(b) - jobTime(a));
}

export function filterJobs({
  view,
  active,
  history,
  queueFilter,
  historyFilter,
  query,
}: {
  view: AppView;
  active: readonly Job[];
  history: readonly Job[];
  queueFilter: QueueFilter;
  historyFilter: HistoryFilter;
  query: string;
}): Job[] {
  const source = view === "history" ? history : active;
  return source.filter((job) => {
    if (view === "history") {
      if (historyFilter !== "all" && job.state !== historyFilter) return false;
    } else if (queueFilter === "running") {
      if (job.state !== "running" && job.state !== "pausing") return false;
    } else if (queueFilter !== "all" && job.state !== queueFilter) {
      return false;
    }
    return matchesQuery(job, query);
  });
}

export function countJobs(active: readonly Job[], history: readonly Job[]): JobCounts {
  return {
    active: active.length,
    running: active.filter((job) => ["running", "pausing"].includes(job.state)).length,
    queued: active.filter((job) => job.state === "queued").length,
    pausable: active.filter((job) => ["running", "queued"].includes(job.state)).length,
    paused: active.filter((job) => job.state === "paused").length,
    done: history.length,
    completed: history.filter((job) => job.state === "completed").length,
    failed: history.filter((job) => job.state === "failed").length,
    cancelled: history.filter((job) => job.state === "cancelled").length,
    recovered: active.filter(
      (job) =>
        job.state === "paused" &&
        job.error?.startsWith("Interrupted before completion"),
    ).length,
  };
}

export function queuedJobIds(active: readonly Job[]): string[] {
  return active
    .filter((job) => job.state === "queued" && job.queuePosition !== null)
    .sort((a, b) => queuePosition(a) - queuePosition(b))
    .map((job) => job.id);
}

export function historyDayKey(job: Job): string {
  return new Date(jobTime(job)).toDateString();
}

export function historyDayLabel(job: Job): string {
  const date = new Date(jobTime(job));
  const today = new Date();
  const yesterday = new Date(today);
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

function matchesQuery(job: Job, value: string): boolean {
  const query = value.trim().toLocaleLowerCase();
  if (!query) return true;
  return [
    job.spec.title,
    job.spec.url,
    job.spec.presetId,
    job.spec.collection?.title,
    job.error,
    job.outputFile,
    job.state,
  ].some((candidate) => candidate?.toLocaleLowerCase().includes(query));
}

function queuePosition(job: Job): number {
  return job.queuePosition ?? Number.MAX_SAFE_INTEGER;
}

function jobTime(job: Job): number {
  return job.finishedAt ?? job.createdAt;
}
