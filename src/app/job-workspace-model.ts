import { isTerminal, type Job, type JobState } from "@/lib/types";

export const PAGE_SIZE = 25;

export type JobFilter = "all" | "active" | "finished";

const ACTIVE_STATES: JobState[] = ["running", "pausing", "paused", "queued"];

export interface JobCounts {
  active: number;
  queued: number;
  pausable: number;
  paused: number;
  done: number;
}

export function orderedActiveJobs(jobMap: ReadonlyMap<string, Job>): Job[] {
  return [...jobMap.values()]
    .filter((job) => ACTIVE_STATES.includes(job.state))
    .sort((a, b) => {
      const stateOrder =
        ACTIVE_STATES.indexOf(a.state) - ACTIVE_STATES.indexOf(b.state);
      if (stateOrder !== 0) return stateOrder;
      if (a.state === "queued") return queuePosition(a) - queuePosition(b);
      return a.createdAt - b.createdAt;
    });
}

export function countJobs(active: readonly Job[], done = 0): JobCounts {
  const counts: JobCounts = {
    active: active.length,
    queued: 0,
    pausable: 0,
    paused: 0,
    done,
  };
  for (const job of active) {
    if (job.state === "queued") counts.queued++;
    if (job.state === "running" || job.state === "queued") counts.pausable++;
    if (job.state === "paused") counts.paused++;
  }
  return counts;
}

// Active jobs share one section; finished jobs are grouped by the day they ended.
export function jobSectionKey(job: Job): string {
  return isTerminal(job.state)
    ? new Date(jobTime(job)).toDateString()
    : "active";
}

export function jobSectionLabel(job: Job): string {
  return isTerminal(job.state) ? historyDayLabel(job) : "Active";
}

const dayFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  month: "short",
  day: "numeric",
});
const datedDayFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  month: "short",
  day: "numeric",
  year: "numeric",
});

function historyDayLabel(job: Job): string {
  const date = new Date(jobTime(job));
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.getFullYear() === today.getFullYear()
    ? dayFormatter.format(date)
    : datedDayFormatter.format(date);
}

function queuePosition(job: Job): number {
  return job.queuePosition ?? Number.MAX_SAFE_INTEGER;
}

function jobTime(job: Job): number {
  return job.finishedAt ?? job.createdAt;
}
