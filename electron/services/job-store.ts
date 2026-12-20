import type { HistoryPage, JobsDb } from "./db";
import { duplicateDownloadKey } from "../shared/duplicate-download";
import { filterJobsByQuery } from "../shared/job-search";
import { isTerminal, type Job, type JobSpec } from "../shared/job.types";

// Finished jobs kept in memory beyond the ones still in use.
const HISTORY_CACHE_SIZE = 100;

// Where every job lives. Saved jobs are written to the database, which is
// the history. Incognito jobs, and every job when there is no database,
// exist only in memory for this session: callers never need to know which.
export class JobStore {
  private readonly jobs = new Map<string, Job>();
  private readonly privateIds = new Set<string>();

  constructor(private readonly db: JobsDb | null) {}

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  has(id: string): boolean {
    return this.jobs.has(id);
  }

  list(): Job[] {
    return [...this.jobs.values()];
  }

  isPrivate(id: string): boolean {
    return this.privateIds.has(id);
  }

  // The job from memory, or from history, keeping it in memory from then on.
  lookup(id: string): Job | undefined {
    const job = this.jobs.get(id) ?? this.db?.get(id);
    if (job) this.jobs.set(id, job);
    return job;
  }

  // The job from memory or history, without loading it into memory.
  peek(id: string): Job | undefined {
    return this.jobs.get(id) ?? this.db?.get(id);
  }

  add(jobs: Job[], incognito: boolean): void {
    if (!incognito) this.db?.upsertMany(jobs);
    for (const job of jobs) {
      this.jobs.set(job.id, job);
      if (incognito) this.privateIds.add(job.id);
    }
  }

  // Jobs the last run left unfinished, now held in memory.
  loadActive(): Job[] {
    const active = this.db?.loadActive() ?? [];
    for (const job of active) this.jobs.set(job.id, job);
    return active;
  }

  save(job: Job): void {
    if (!this.privateIds.has(job.id)) this.db?.upsert(job);
  }

  saveMany(jobs: readonly Job[]): void {
    const saved = jobs.filter((job) => !this.privateIds.has(job.id));
    if (saved.length) this.db?.upsertMany(saved);
  }

  saveQueueOrder(ids: readonly string[]): void {
    this.db?.setQueueOrder(
      ids.map((id) => (this.privateIds.has(id) ? null : id)),
    );
  }

  privateJobs(): Job[] {
    return this.list().filter((job) => this.privateIds.has(job.id));
  }

  delete(id: string): void {
    this.jobs.delete(id);
    if (!this.privateIds.delete(id)) this.db?.delete(id);
  }

  // Finished jobs stay in memory only while something may still touch them;
  // the database is the history.
  trimHistory(inUse: (id: string) => boolean): void {
    if (!this.db) return;
    const finished = this.list().filter(
      (job) =>
        isTerminal(job.state) && !inUse(job.id) && !this.privateIds.has(job.id),
    );
    const excess = Math.max(0, finished.length - HISTORY_CACHE_SIZE);
    for (const job of finished.slice(0, excess)) this.jobs.delete(job.id);
  }

  // Finished jobs saved nowhere but memory.
  private sessionHistory(): Job[] {
    return this.list().filter(
      (job) => isTerminal(job.state) && this.inMemoryOnly(job.id),
    );
  }

  private inMemoryOnly(id: string): boolean {
    return !this.db || this.privateIds.has(id);
  }

  historyPage(query: string, offset: number, limit: number): HistoryPage {
    const page = this.preparePage(query, offset, limit);
    return page.merge(this.db?.historyPage(query, page.offset, page.limit));
  }

  async historyPageAsync(
    query: string,
    offset: number,
    limit: number,
  ): Promise<HistoryPage> {
    const page = this.preparePage(query, offset, limit);
    const stored = await this.db?.historyPageAsync(
      query,
      page.offset,
      page.limit,
    );
    return page.merge(stored);
  }

  private preparePage(query: string, offset: number, limit: number) {
    const session = this.sessionHistory();
    const sessionMatches = filterJobsByQuery(session, query);
    const dbOffset = Math.max(0, offset - sessionMatches.length);
    return {
      offset: dbOffset,
      limit: offset - dbOffset + limit,
      merge: (stored?: HistoryPage) => {
        if (!session.length && stored) return stored;
        return mergeHistory(
          stored,
          sessionMatches,
          session.length,
          offset,
          limit,
          dbOffset,
        );
      },
    };
  }

  completedDuplicateCounts(specs: readonly JobSpec[]): number[] {
    const sessionCompleted = this.sessionHistory().filter(
      (job) => job.state === "completed",
    );
    return specs.map((spec) => {
      const key = duplicateDownloadKey(spec);
      const inSession = sessionCompleted.filter(
        (job) => duplicateDownloadKey(job.spec) === key,
      ).length;
      return (this.db?.completedDuplicateCount(spec) ?? 0) + inSession;
    });
  }

  // Finished jobs, optionally only those finished before the cutoff.
  finishedJobs(cutoffMs?: number): Job[] {
    const finishedBefore = (job: Job) =>
      cutoffMs === undefined ||
      (job.finishedAt !== null && job.finishedAt < cutoffMs);
    return [
      ...(this.db?.terminalJobs(cutoffMs) ?? []),
      ...this.sessionHistory().filter(finishedBefore),
    ];
  }
}

export function compareHistory(a: Job, b: Job): number {
  return (
    (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt) ||
    b.id.localeCompare(a.id)
  );
}

function mergeHistory(
  stored: HistoryPage | undefined,
  sessionMatches: Job[],
  sessionCount: number,
  offset: number,
  limit: number,
  dbOffset: number,
): HistoryPage {
  // Rows before dbOffset cannot enter the requested page, even if every
  // matching session job sorts ahead of them.
  const firstStored = stored?.jobs[0];
  const visibleSession =
    dbOffset === 0
      ? sessionMatches
      : sessionMatches.filter(
          (job) => firstStored && compareHistory(job, firstStored) >= 0,
        );
  const skipped = dbOffset + sessionMatches.length - visibleSession.length;
  const candidates = [...(stored?.jobs ?? []), ...visibleSession];
  const start = Math.max(0, offset - skipped);
  return {
    jobs: candidates.sort(compareHistory).slice(start, start + limit),
    total: sessionCount + (stored?.total ?? 0),
    matched: sessionMatches.length + (stored?.matched ?? 0),
  };
}
