import {
  isTerminal,
  TERMINAL_JOB_STATES,
  type Job,
  type JobState,
} from "@/lib/types";

export type JobFilter = "all" | "active" | "finished";

const ACTIVE_STATES: JobState[] = ["running", "pausing", "paused", "queued"];
const STATE_ORDER: JobState[] = [...ACTIVE_STATES, ...TERMINAL_JOB_STATES];

export interface JobCounts {
  active: number;
  queued: number;
  pausable: number;
  paused: number;
  done: number;
  recovered: number;
}

export function orderJobs(jobMap: ReadonlyMap<string, Job>): Job[] {
  return [...jobMap.values()].sort((a, b) => {
    const stateOrder =
      STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state);
    if (stateOrder !== 0) return stateOrder;
    if (a.state === "queued" && b.state === "queued") {
      return queuePosition(a) - queuePosition(b);
    }
    if (isTerminal(a.state) && isTerminal(b.state)) {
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
    .filter((job) => isTerminal(job.state))
    .sort((a, b) => jobTime(b) - jobTime(a));
}

export function filterJobs({
  active,
  history,
  filter,
  query,
}: {
  active: readonly Job[];
  history: readonly Job[];
  filter: JobFilter;
  query: string;
}): Job[] {
  const source =
    filter === "active"
      ? active
      : filter === "finished"
        ? history
        : [...active, ...history];
  return source.filter((job) => matchesQuery(job, query));
}

export function countJobs(
  active: readonly Job[],
  history: readonly Job[],
): JobCounts {
  const counts: JobCounts = {
    active: active.length,
    queued: 0,
    pausable: 0,
    paused: 0,
    done: history.length,
    recovered: 0,
  };
  for (const job of active) {
    if (job.state === "queued") counts.queued++;
    if (job.state === "running" || job.state === "queued") counts.pausable++;
    if (job.state !== "paused") continue;
    counts.paused++;
    if (job.error?.startsWith("Interrupted before completion"))
      counts.recovered++;
  }
  return counts;
}

export function queuedJobIds(active: readonly Job[]): string[] {
  return active
    .filter((job) => job.state === "queued" && job.queuePosition !== null)
    .sort((a, b) => queuePosition(a) - queuePosition(b))
    .map((job) => job.id);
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
