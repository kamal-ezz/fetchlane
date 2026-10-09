import Database from "better-sqlite3";
import * as path from "path";
import * as fs from "fs";
import { duplicateDownloadKey } from "../core/duplicate-download";
import type { JobSpec } from "./manager.types";
import type { Job, JobState } from "./manager.types";
import { restorePersistedSpec } from "./job-restore";
export { isTerminal } from "./manager.types";

interface Row {
  id: string;
  spec: string;
  state: string;
  error: string | null;
  output_file: string | null;
  downloaded_bytes: number | null;
  total_bytes: number | null;
  total_bytes_estimate: number | null;
  queue_position: number | null;
  created_at: number;
  finished_at: number | null;
  log: string | null;
}

export class JobsDb {
  private db: Database.Database;
  private upsertStatement: Database.Statement;

  constructor(userDataDir: string) {
    fs.mkdirSync(userDataDir, { recursive: true });
    const file = path.join(userDataDir, "jobs.db");
    this.db = new Database(file);
    this.db.function("download_key", { deterministic: true }, (spec: unknown) =>
      duplicateDownloadKey(restorePersistedSpec(String(spec)).spec),
    );
    try {
      this.db.pragma("journal_mode = WAL");
      this.migrate();
    } catch (error) {
      this.db.close();
      throw error;
    }
    this.db.function("casefold", { deterministic: true }, (value: unknown) =>
      typeof value === "string" ? value.toLowerCase() : "",
    );
    this.upsertStatement = this.db.prepare(
      `INSERT INTO jobs (
         id, spec, state, error, output_file, downloaded_bytes,
         total_bytes, total_bytes_estimate, queue_position,
         created_at, finished_at, log, duplicate_key
       )
       VALUES (
         @id, @spec, @state, @error, @output_file, @downloaded_bytes,
         @total_bytes, @total_bytes_estimate, @queue_position,
         @created_at, @finished_at, @log, @duplicate_key
       )
       ON CONFLICT(id) DO UPDATE SET
         spec                 = excluded.spec,
         duplicate_key        = excluded.duplicate_key,
         state                = excluded.state,
         error                = excluded.error,
         output_file          = excluded.output_file,
         downloaded_bytes     = excluded.downloaded_bytes,
         total_bytes          = excluded.total_bytes,
         total_bytes_estimate = excluded.total_bytes_estimate,
         queue_position       = excluded.queue_position,
         finished_at          = excluded.finished_at,
         log                  = excluded.log`,
    );
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS jobs (
        id          TEXT PRIMARY KEY,
        spec        TEXT NOT NULL,
        state       TEXT NOT NULL,
        error       TEXT,
        output_file TEXT,
        total_bytes INTEGER,
        created_at  INTEGER NOT NULL,
        finished_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS jobs_created_at_idx ON jobs (created_at DESC);
      CREATE INDEX IF NOT EXISTS jobs_finished_at_idx ON jobs (finished_at)
        WHERE finished_at IS NOT NULL;

      CREATE TABLE IF NOT EXISTS kv (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      DROP TABLE IF EXISTS recent_urls;
      DROP TABLE IF EXISTS direct_downloads;
      DROP TABLE IF EXISTS hls_downloads;
    `);
    if (!this.hasColumn("jobs", "log")) {
      this.db.exec("ALTER TABLE jobs ADD COLUMN log TEXT");
    }
    if (!this.hasColumn("jobs", "downloaded_bytes")) {
      this.db.exec("ALTER TABLE jobs ADD COLUMN downloaded_bytes INTEGER");
    }
    if (!this.hasColumn("jobs", "total_bytes_estimate")) {
      this.db.exec("ALTER TABLE jobs ADD COLUMN total_bytes_estimate INTEGER");
    }
    if (!this.hasColumn("jobs", "queue_position")) {
      this.db.exec("ALTER TABLE jobs ADD COLUMN queue_position INTEGER");
    }
    if (!this.hasColumn("jobs", "duplicate_key")) {
      this.db.transaction(() => {
        this.db.exec("ALTER TABLE jobs ADD COLUMN duplicate_key TEXT");
        this.db.exec("UPDATE jobs SET duplicate_key = download_key(spec)");
      })();
    }
    this.db.exec(
      "CREATE INDEX IF NOT EXISTS jobs_duplicate_key_idx ON jobs (duplicate_key, state); CREATE INDEX IF NOT EXISTS jobs_history_time_idx ON jobs (COALESCE(finished_at, created_at) DESC, id DESC) WHERE state IN ('completed', 'failed', 'cancelled')",
    );
  }

  private hasColumn(table: string, col: string): boolean {
    const rows = this.db.prepare(`PRAGMA table_info(${table})`).all() as {
      name: string;
    }[];
    return rows.some((r) => r.name === col);
  }

  kvGet<T = unknown>(key: string): T | null {
    const row = this.db
      .prepare("SELECT value FROM kv WHERE key = ?")
      .get(key) as { value: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return null;
    }
  }

  kvSet(key: string, value: unknown): void {
    this.db
      .prepare(
        "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(key, JSON.stringify(value));
  }

  kvSetMany(entries: ReadonlyArray<readonly [string, unknown]>): void {
    const statement = this.db.prepare(
      "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    );
    this.db.transaction((values: ReadonlyArray<readonly [string, unknown]>) => {
      for (const [key, value] of values) {
        statement.run(key, JSON.stringify(value));
      }
    })(entries);
  }

  upsertMany(jobs: Job[]): void {
    const transaction = this.db.transaction((batch: Job[]) => {
      for (const job of batch) this.upsert(job);
    });
    transaction(jobs);
  }

  upsert(job: Job): void {
    const log =
      job.state === "completed"
        ? null
        : job.logTail.length
          ? job.logTail.slice(-100).join("\n")
          : null;
    this.upsertStatement.run({
      id: job.id,
      spec: JSON.stringify(job.spec),
      duplicate_key: duplicateDownloadKey(job.spec),
      state: job.state,
      error: job.error,
      output_file: job.outputFile,
      downloaded_bytes: job.progress.downloadedBytes,
      total_bytes: job.progress.totalBytes,
      total_bytes_estimate: job.progress.totalBytesEstimate,
      queue_position: job.queuePosition,
      created_at: job.createdAt,
      finished_at: job.finishedAt,
      log,
    });
  }

  delete(id: string): void {
    this.db.prepare("DELETE FROM jobs WHERE id = ?").run(id);
  }

  deleteTerminalJobs(): number {
    return this.db
      .prepare(
        `DELETE FROM jobs
         WHERE state IN ('completed', 'failed', 'cancelled')`,
      )
      .run().changes;
  }

  deleteTerminalJobsBefore(cutoffMs: number): number {
    return this.db
      .prepare(
        `DELETE FROM jobs
         WHERE state IN ('completed', 'failed', 'cancelled')
           AND finished_at < ?`,
      )
      .run(cutoffMs).changes;
  }

  setQueueOrder(orderedIds: string[]): void {
    const update = this.db.prepare(
      "UPDATE jobs SET queue_position = ? WHERE id = ? AND state = 'queued'",
    );
    this.db.transaction(() => {
      for (const [position, id] of orderedIds.entries()) {
        update.run(position, id);
      }
    })();
  }

  get(id: string): Job | undefined {
    const row = this.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as
      | Row
      | undefined;
    return row ? restoreRow(row) : undefined;
  }

  terminalIds(cutoff?: number): string[] {
    return (
      this.db
        .prepare(
          `SELECT id FROM jobs WHERE state IN ('completed', 'failed', 'cancelled')${cutoff === undefined ? "" : " AND finished_at < ?"}`,
        )
        .all(...(cutoff === undefined ? [] : [cutoff])) as { id: string }[]
    ).map((row) => row.id);
  }

  completedDuplicateCount(spec: JobSpec): number {
    return (
      this.db
        .prepare(
          "SELECT COUNT(*) AS count FROM jobs WHERE duplicate_key = ? AND state = 'completed'",
        )
        .get(duplicateDownloadKey(spec)) as { count: number }
    ).count;
  }

  historyPage(query: string, offset: number, limit: number): HistoryPage {
    const terminal = "state IN ('completed', 'failed', 'cancelled')";
    const search = query.trim().toLowerCase();
    const where = search
      ? `${terminal} AND (instr(casefold(CASE WHEN json_valid(spec) THEN coalesce(json_extract(spec, '$.title'), '') || char(10) || coalesce(json_extract(spec, '$.url'), '') || char(10) || coalesce(json_extract(spec, '$.presetId'), '') || char(10) || coalesce(json_extract(spec, '$.collection.title'), '') ELSE '' END || char(10) || coalesce(error, '') || char(10) || coalesce(output_file, '') || char(10) || state), ?) > 0)`
      : terminal;
    const params = search ? [search] : [];
    const total = (
      this.db
        .prepare(`SELECT COUNT(*) AS count FROM jobs WHERE ${terminal}`)
        .get() as { count: number }
    ).count;
    const matched = search
      ? (
          this.db
            .prepare(`SELECT COUNT(*) AS count FROM jobs WHERE ${where}`)
            .get(...params) as { count: number }
        ).count
      : total;
    const rows = this.db
      .prepare(
        `SELECT * FROM jobs WHERE ${where} ORDER BY COALESCE(finished_at, created_at) DESC, id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as Row[];
    return { jobs: rows.map(restoreRow), total, matched };
  }

  loadAll(includeTerminal = true): Job[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM jobs ${includeTerminal ? "" : "WHERE state NOT IN ('completed', 'failed', 'cancelled')"} ORDER BY created_at ASC`,
      )
      .all() as Row[];
    return rows.map(restoreRow);
  }

  close(): void {
    this.db.close();
  }
}

function restoreRow(r: Row): Job {
  const restored = restorePersistedSpec(r.spec);
  const state = restored.state ?? (r.state as JobState);
  const completed = state === "completed";
  const total = r.total_bytes ?? r.total_bytes_estimate;
  const downloaded = completed
    ? (r.downloaded_bytes ?? r.total_bytes ?? r.total_bytes_estimate)
    : r.downloaded_bytes;
  return {
    id: r.id,
    spec: restored.spec,
    state,
    progress: {
      downloadedBytes: downloaded,
      totalBytes: r.total_bytes,
      totalBytesEstimate: r.total_bytes_estimate,
      speedBps: null,
      etaSeconds: null,
      percent:
        downloaded !== null && total !== null && total > 0
          ? Math.min(100, (downloaded / total) * 100)
          : completed
            ? 100
            : null,
    },
    error: restored.error ?? r.error,
    logTail: r.log ? r.log.split("\n") : [],
    outputFile: r.output_file,
    queuePosition: restored.error ? null : r.queue_position,
    createdAt: r.created_at,
    finishedAt: restored.error
      ? (r.finished_at ?? r.created_at)
      : r.finished_at,
  } satisfies Job;
}

export interface HistoryPage {
  jobs: Job[];
  total: number;
  matched: number;
}
