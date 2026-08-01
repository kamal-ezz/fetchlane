import Database from "better-sqlite3";
import * as path from "path";
import * as fs from "fs";
import type { Job, JobSpec, JobState } from "./manager";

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

const TERMINAL_STATES: ReadonlySet<JobState> = new Set([
  "completed",
  "failed",
  "cancelled",
]);

export function isTerminal(state: JobState): boolean {
  return TERMINAL_STATES.has(state);
}

export class JobsDb {
  private db: Database.Database;

  constructor(userDataDir: string) {
    fs.mkdirSync(userDataDir, { recursive: true });
    const file = path.join(userDataDir, "jobs.db");
    this.db = new Database(file);
    this.db.pragma("journal_mode = WAL");
    this.migrate();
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

      CREATE TABLE IF NOT EXISTS kv (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      DROP TABLE IF EXISTS recent_urls;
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
  }

  private hasColumn(table: string, col: string): boolean {
    const rows = this.db
      .prepare(`PRAGMA table_info(${table})`)
      .all() as { name: string }[];
    return rows.some((r) => r.name === col);
  }

  kvGet<T = unknown>(key: string): T | null {
    const row = this.db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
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

  kvDelete(key: string): void {
    this.db.prepare("DELETE FROM kv WHERE key = ?").run(key);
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
    this.db
      .prepare(
        `INSERT INTO jobs (
           id, spec, state, error, output_file, downloaded_bytes,
           total_bytes, total_bytes_estimate, queue_position,
           created_at, finished_at, log
         )
         VALUES (
           @id, @spec, @state, @error, @output_file, @downloaded_bytes,
           @total_bytes, @total_bytes_estimate, @queue_position,
           @created_at, @finished_at, @log
         )
         ON CONFLICT(id) DO UPDATE SET
           spec                 = excluded.spec,
           state                = excluded.state,
           error                = excluded.error,
           output_file          = excluded.output_file,
           downloaded_bytes     = excluded.downloaded_bytes,
           total_bytes          = excluded.total_bytes,
           total_bytes_estimate = excluded.total_bytes_estimate,
           queue_position       = excluded.queue_position,
           finished_at          = excluded.finished_at,
           log                  = excluded.log`,
      )
      .run({
        id: job.id,
        spec: JSON.stringify(job.spec),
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
    const transaction = this.db.transaction(() => {
      const result = this.db
        .prepare(
          `DELETE FROM jobs
           WHERE state IN ('completed', 'failed', 'cancelled')`,
        )
        .run();
      return result.changes;
    });
    return transaction();
  }

  deleteTerminalJobsBefore(cutoffMs: number): number {
    if (!Number.isFinite(cutoffMs)) {
      throw new Error("cutoffMs must be a finite number");
    }
    const transaction = this.db.transaction(() => {
      const result = this.db
        .prepare(
          `DELETE FROM jobs
           WHERE state IN ('completed', 'failed', 'cancelled')
             AND finished_at < ?`,
        )
        .run(cutoffMs);
      return result.changes;
    });
    return transaction();
  }

  setQueueOrder(orderedIds: string[]): void {
    const transaction = this.db.transaction(() => {
      const rows = this.db
        .prepare(
          "SELECT id FROM jobs WHERE state = 'queued' AND queue_position IS NOT NULL",
        )
        .all() as { id: string }[];
      const queuedIds = new Set(rows.map((row) => row.id));
      const requestedIds = new Set(orderedIds);
      const exact =
        orderedIds.every((id) => typeof id === "string") &&
        requestedIds.size === orderedIds.length &&
        requestedIds.size === queuedIds.size &&
        orderedIds.every((id) => queuedIds.has(id));
      if (!exact) {
        throw new Error("Queue order does not match persisted queued jobs");
      }

      const update = this.db.prepare(
        "UPDATE jobs SET queue_position = ? WHERE id = ? AND state = 'queued'",
      );
      for (const [position, id] of orderedIds.entries()) {
        update.run(position, id);
      }
    });
    transaction();
  }

  loadAll(): Job[] {
    const rows = this.db
      .prepare("SELECT * FROM jobs ORDER BY created_at ASC")
      .all() as Row[];
    return rows.map((r) => {
      let spec: JobSpec;
      try {
        spec = JSON.parse(r.spec) as JobSpec;
      } catch {
        spec = {
          url: "",
          format: null,
          outputTemplate: null,
          outputDir: "",
          presetId: null,
          extraArgs: [],
          title: null,
          playlistItems: null,
        };
      }
      const completed = r.state === "completed";
      const total = r.total_bytes ?? r.total_bytes_estimate;
      const downloaded = completed
        ? (r.total_bytes ?? r.downloaded_bytes)
        : r.downloaded_bytes;
      return {
        id: r.id,
        spec,
        state: r.state as JobState,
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
        error: r.error,
        logTail: r.log ? r.log.split("\n") : [],
        outputFile: r.output_file,
        queuePosition: r.queue_position,
        createdAt: r.created_at,
        finishedAt: r.finished_at,
      } satisfies Job;
    });
  }


  close(): void {
    this.db.close();
  }
}
