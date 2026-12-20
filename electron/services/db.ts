import { redactDiagnostics } from "../shared/diagnostics";
import { HistoryReader } from "./history-reader";
import Database from "better-sqlite3";
import * as path from "path";
import * as fs from "fs";
import {
  alternateDuplicateDownloadKey,
  duplicateDownloadKey,
} from "../shared/duplicate-download";
import {
  TERMINAL_JOB_STATES,
  type Job,
  type JobSpec,
  type JobState,
} from "../shared/job.types";
import { restorePersistedSpec } from "./job-restore";

const TERMINAL_STATES_SQL = TERMINAL_JOB_STATES.map(
  (state) => `'${state}'`,
).join(", ");
const UPSERT_KV_SQL =
  "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value";

// Bump when an upgrade step is added to migrate(). Version 0 is any database
// written before versioning, which may lack the columns added since.
const SCHEMA_VERSION = 2;
const ADDED_JOB_COLUMNS = [
  ["log", "TEXT"],
  ["downloaded_bytes", "INTEGER"],
  ["total_bytes_estimate", "INTEGER"],
  ["queue_position", "INTEGER"],
  ["duplicate_key", "TEXT"],
] as const;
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
  restart: string | null;
}

const HISTORY_SEARCH_FIELDS = [
  "CASE WHEN json_valid(spec) THEN json_extract(spec, '$.title') END",
  "CASE WHEN json_valid(spec) THEN json_extract(spec, '$.url') END",
  "CASE WHEN json_valid(spec) THEN json_extract(spec, '$.collection.title') END",
  "error",
  "output_file",
  "state",
];
const HISTORY_SEARCH_PREDICATE = HISTORY_SEARCH_FIELDS.map(
  (field) => `instr(casefold(${field}), @search) > 0`,
).join(" OR ");

export class JobsDb {
  private db: Database.Database;
  private readonly reader: HistoryReader;
  private upsertStatement: Database.Statement;
  private readonly statements = new Map<string, Database.Statement>();

  constructor(userDataDir: string) {
    fs.mkdirSync(userDataDir, { recursive: true });
    const file = path.join(userDataDir, "jobs.db");
    this.db = new Database(file);
    this.reader = new HistoryReader(file);
    this.db.function("download_key", { deterministic: true }, (spec: unknown) =>
      duplicateDownloadKey(restorePersistedSpec(String(spec)).spec),
    );
    try {
      this.db.pragma("journal_mode = WAL");
      this.db.transaction(() => this.migrate())();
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
         created_at, finished_at, log, duplicate_key, restart
       )
       VALUES (
         @id, @spec, @state, @error, @output_file, @downloaded_bytes,
         @total_bytes, @total_bytes_estimate, @queue_position,
         @created_at, @finished_at, @log, @duplicate_key, @restart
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
         restart              = excluded.restart,
         log                  = excluded.log`,
    );
  }

  private migrate(): void {
    this.createTables();
    const version = this.db.pragma("user_version", { simple: true }) as number;
    if (version < 1) this.upgradeUnversioned();
    if (version < 2) {
      this.db.exec("ALTER TABLE jobs ADD COLUMN restart TEXT");
      this.createHistorySearch();
    }
    this.createIndexes();
    if (version < SCHEMA_VERSION)
      this.db.pragma(`user_version = ${SCHEMA_VERSION}`);
  }

  // Databases from before versioning have the original columns only.
  private upgradeUnversioned(): void {
    const columns = new Set(
      (this.db.pragma("table_info(jobs)") as Array<{ name: string }>).map(
        (column) => column.name,
      ),
    );
    for (const [column, type] of ADDED_JOB_COLUMNS) {
      if (!columns.has(column))
        this.db.exec(`ALTER TABLE jobs ADD COLUMN ${column} ${type}`);
    }
    this.db.exec(
      "UPDATE jobs SET duplicate_key = download_key(spec) WHERE duplicate_key IS NULL",
    );
  }

  // Keep one column per field so literal matches cannot cross boundaries.
  // The triggers also cover rows written by previous app versions.
  private createHistorySearch(): void {
    const fields = HISTORY_SEARCH_FIELDS.join(", ");
    const columns = "rowid, title, url, collection, error, output_file, state";
    const add = `INSERT INTO history_search (${columns})
      SELECT rowid, ${fields} FROM jobs WHERE state IN (${TERMINAL_STATES_SQL})`;
    this.db.exec(`
      CREATE VIRTUAL TABLE history_search USING fts5(
        title, url, collection, error, output_file, state, tokenize='trigram'
      );
      ${add};
      CREATE TRIGGER history_insert AFTER INSERT ON jobs
        WHEN new.state IN (${TERMINAL_STATES_SQL}) BEGIN
          ${add} AND rowid = new.rowid;
        END;
      CREATE TRIGGER history_delete AFTER DELETE ON jobs
        WHEN old.state IN (${TERMINAL_STATES_SQL}) BEGIN
          DELETE FROM history_search WHERE rowid = old.rowid;
        END;
      CREATE TRIGGER history_update AFTER UPDATE OF spec, state, error, output_file ON jobs
        WHEN old.state IN (${TERMINAL_STATES_SQL}) OR new.state IN (${TERMINAL_STATES_SQL}) BEGIN
          DELETE FROM history_search WHERE rowid = old.rowid;
          ${add} AND rowid = new.rowid;
        END;
    `);
  }

  private createTables(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS jobs (
        id          TEXT PRIMARY KEY,
        spec        TEXT NOT NULL,
        state       TEXT NOT NULL,
        error       TEXT,
        output_file TEXT,
        total_bytes INTEGER,
        created_at  INTEGER NOT NULL,
        finished_at INTEGER,
        log TEXT,
        downloaded_bytes INTEGER,
        total_bytes_estimate INTEGER,
        queue_position INTEGER,
        duplicate_key TEXT
      );

      CREATE TABLE IF NOT EXISTS kv (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  private createIndexes(): void {
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS jobs_created_at_idx ON jobs (created_at DESC);
      CREATE INDEX IF NOT EXISTS jobs_finished_at_idx ON jobs (finished_at)
        WHERE finished_at IS NOT NULL;
      CREATE INDEX IF NOT EXISTS jobs_duplicate_key_idx ON jobs (duplicate_key, state);
      CREATE INDEX IF NOT EXISTS jobs_history_time_idx ON jobs (COALESCE(finished_at, created_at) DESC, id DESC)
        WHERE state IN (${TERMINAL_STATES_SQL});
    `);
  }

  // Statements are compiled once per distinct SQL text.
  private prepare(sql: string): Database.Statement {
    let statement = this.statements.get(sql);
    if (!statement) {
      statement = this.db.prepare(sql);
      this.statements.set(sql, statement);
    }
    return statement;
  }

  kvGet<T = unknown>(key: string): T | null {
    const row = this.prepare("SELECT value FROM kv WHERE key = ?").get(key) as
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
    this.prepare(UPSERT_KV_SQL).run(key, JSON.stringify(value));
  }

  upsertMany(jobs: Job[]): void {
    const transaction = this.db.transaction((batch: Job[]) => {
      for (const job of batch) this.upsert(job);
    });
    transaction(jobs);
  }

  upsert(job: Job): void {
    const keepLog = job.state !== "completed" && job.logTail.length > 0;
    const log = keepLog ? job.logTail.slice(-100).join("\n") : null;
    this.upsertStatement.run({
      id: job.id,
      spec: JSON.stringify(job.spec),
      duplicate_key: duplicateDownloadKey(job.spec),
      state: job.state,
      restart: job.restart ?? null,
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
    this.prepare("DELETE FROM jobs WHERE id = ?").run(id);
  }

  terminalJobs(cutoff?: number): Job[] {
    const rows = this.prepare(
      `SELECT * FROM jobs WHERE state IN (${TERMINAL_STATES_SQL})
         AND (@cutoff IS NULL OR finished_at < @cutoff)`,
    ).all({ cutoff: cutoff ?? null }) as Row[];
    return rows.map(restoreRow);
  }

  setQueueOrder(orderedIds: readonly (string | null)[]): void {
    const update = this.prepare(
      "UPDATE jobs SET queue_position = ? WHERE id = ? AND state = 'queued'",
    );
    const positions = orderedIds.flatMap((id, position) =>
      id === null ? [] : [[position, id] as const],
    );
    this.db.transaction(() => {
      for (const [position, id] of positions) update.run(position, id);
    })();
  }

  get(id: string): Job | undefined {
    const row = this.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as
      | Row
      | undefined;
    return row ? restoreRow(row) : undefined;
  }

  completedDuplicateCount(spec: JobSpec): number {
    return (
      this.prepare(
        "SELECT COUNT(*) AS count FROM jobs WHERE duplicate_key IN (?, ?) AND state = 'completed'",
      ).get(
        duplicateDownloadKey(spec),
        alternateDuplicateDownloadKey(spec),
      ) as { count: number }
    ).count;
  }

  historyPage(query: string, offset: number, limit: number): HistoryPage {
    return readHistory(this.db, query, offset, limit);
  }

  historyPageAsync(
    query: string,
    offset: number,
    limit: number,
  ): Promise<HistoryPage> {
    return this.reader.read(query, offset, limit);
  }

  loadActive(): Job[] {
    const rows = this.prepare(
      `SELECT * FROM jobs WHERE state NOT IN (${TERMINAL_STATES_SQL}) ORDER BY created_at ASC`,
    ).all() as Row[];
    return rows.map(restoreRow);
  }

  close(): void {
    this.reader.close();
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
    restart: restored.error ? undefined : restoredRestart(r),
    progress: {
      downloadedBytes: downloaded,
      totalBytes: r.total_bytes,
      totalBytesEstimate: r.total_bytes_estimate,
      speedBps: null,
      etaSeconds: null,
      percent: restoredPercent(downloaded, total, completed),
    },
    error: restored.error ?? (r.error ? redactDiagnostics(r.error) : null),
    logTail: r.log ? redactDiagnostics(r.log).split("\n") : [],
    outputFile: r.output_file,
    queuePosition: restored.error ? null : r.queue_position,
    createdAt: r.created_at,
    finishedAt: restored.error
      ? (r.finished_at ?? r.created_at)
      : r.finished_at,
  } satisfies Job;
}

function restoredRestart(row: Row): Job["restart"] {
  if (row.restart === "fresh" || row.restart === "staged") return row.restart;
  // Version 1 cleared the error on retry. Only the last request since the
  // last run can still be pending. Never restart an already resumed transfer.
  if (!row.log || (row.state !== "queued" && row.state !== "paused"))
    return undefined;
  const note = row.log
    .split("\n")
    .reverse()
    .find((line) =>
      /^\[fetchlane\] (?:retry requested|run started:)/.test(line),
    );
  return note ===
    "[fetchlane] retry requested; re-downloading from scratch because the previous merge failed"
    ? "fresh"
    : undefined;
}

function restoredPercent(
  downloaded: number | null,
  total: number | null,
  completed: boolean,
): number | null {
  if (downloaded !== null && total !== null && total > 0)
    return Math.min(100, (downloaded / total) * 100);
  return completed ? 100 : null;
}

export interface HistoryPage {
  jobs: Job[];
  total: number;
  matched: number;
}

export function readHistory(
  db: Database.Database,
  query: string,
  offset: number,
  limit: number,
): HistoryPage {
  const terminal = `state IN (${TERMINAL_STATES_SQL})`;
  const search = query.trim().toLowerCase();
  // FTS5 needs three characters. Quote the entire phrase so user input
  // never becomes an operator, wildcard or column selector.
  const indexed = [...search].length >= 3 && !search.includes("\0");
  const predicate = indexed
    ? "rowid IN (SELECT rowid FROM history_search WHERE history_search MATCH @search)"
    : HISTORY_SEARCH_PREDICATE;
  const where = search ? `${terminal} AND (${predicate})` : terminal;
  const term = indexed ? `"${search.replaceAll('"', '""')}"` : search;
  const params = search ? [{ search: term }] : [];
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS count FROM jobs WHERE ${terminal}`)
      .get() as { count: number }
  ).count;
  const matched = search
    ? (
        db
          .prepare(`SELECT COUNT(*) AS count FROM jobs WHERE ${where}`)
          .get(...params) as { count: number }
      ).count
    : total;
  const rows = db
    .prepare(
      `SELECT * FROM jobs WHERE ${where} ORDER BY COALESCE(finished_at, created_at) DESC, id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as Row[];
  return { jobs: rows.map(restoreRow), total, matched };
}
