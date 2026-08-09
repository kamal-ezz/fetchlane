import Database from "better-sqlite3";
import * as path from "path";
import * as fs from "fs";
import type { Job, JobState } from "./manager.types";
import { restorePersistedSpec } from "./job-restore";
import type {
  DirectDownloadCheckpoint,
  DirectDownloadPart,
} from "./direct-download.types";
import { validateDirectDownloadCheckpointPaths } from "./direct-download-file";
import { areValidDownloadParts } from "./direct-download-multipart";
import type { HlsDownloadCheckpoint } from "./hls-download.types";
import { validateHlsDownloadCheckpointPaths } from "./hls-download-file";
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

interface DirectDownloadRow {
  url: string;
  temp_path: string;
  output_path: string;
  etag: string | null;
  last_modified: string | null;
  total_bytes: number | null;
  parts: string;
  phase: string;
}

interface HlsDownloadRow {
  source_url: string;
  media_url: string;
  output_path: string;
  work_dir: string;
  fingerprint: string;
  completed: string;
  phase: string;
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

      CREATE TABLE IF NOT EXISTS direct_downloads (
        job_id        TEXT PRIMARY KEY,
        url           TEXT NOT NULL,
        temp_path     TEXT NOT NULL,
        output_path   TEXT NOT NULL,
        etag          TEXT,
        last_modified TEXT,
        total_bytes   INTEGER,
        parts         TEXT NOT NULL DEFAULT '[]',
        phase         TEXT NOT NULL DEFAULT 'downloading'
      );

      CREATE TABLE IF NOT EXISTS hls_downloads (
        job_id      TEXT PRIMARY KEY,
        source_url  TEXT NOT NULL,
        media_url   TEXT NOT NULL,
        output_path TEXT NOT NULL,
        work_dir    TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        completed   TEXT NOT NULL DEFAULT '[]',
        phase       TEXT NOT NULL DEFAULT 'downloading'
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
    if (!this.hasColumn("direct_downloads", "parts")) {
      this.db.exec(
        "ALTER TABLE direct_downloads ADD COLUMN parts TEXT NOT NULL DEFAULT '[]'",
      );
    }
    if (!this.hasColumn("direct_downloads", "phase")) {
      this.db.exec(
        "ALTER TABLE direct_downloads ADD COLUMN phase TEXT NOT NULL DEFAULT 'downloading'",
      );
    }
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

  loadDirectDownload(jobId: string): DirectDownloadCheckpoint | null {
    const row = this.db
      .prepare(
        `SELECT url, temp_path, output_path, etag, last_modified, total_bytes, parts, phase
         FROM direct_downloads
         WHERE job_id = ?`,
      )
      .get(jobId) as DirectDownloadRow | undefined;
    if (!row) return null;
    return restoreDirectDownloadCheckpoint(jobId, row);
  }

  saveDirectDownload(
    jobId: string,
    checkpoint: DirectDownloadCheckpoint,
  ): void {
    if (checkpoint.jobId !== jobId) {
      throw new Error("Direct checkpoint job ID mismatch");
    }
    this.db
      .prepare(
        `INSERT INTO direct_downloads (
           job_id, url, temp_path, output_path, etag, last_modified, total_bytes, parts, phase
         )
         VALUES (
           @job_id, @url, @temp_path, @output_path, @etag, @last_modified, @total_bytes, @parts, @phase
         )
         ON CONFLICT(job_id) DO UPDATE SET
           url           = excluded.url,
           temp_path     = excluded.temp_path,
           output_path   = excluded.output_path,
           etag          = excluded.etag,
           last_modified = excluded.last_modified,
           total_bytes   = excluded.total_bytes,
           parts         = excluded.parts,
           phase         = excluded.phase`,
      )
      .run({
        job_id: jobId,
        url: checkpoint.url,
        temp_path: checkpoint.tempPath,
        output_path: checkpoint.outputPath,
        etag: checkpoint.etag,
        last_modified: checkpoint.lastModified,
        total_bytes: checkpoint.totalBytes,
        parts: JSON.stringify(checkpoint.parts),
        phase: checkpoint.phase,
      });
  }

  deleteDirectDownload(jobId: string): void {
    this.db.prepare("DELETE FROM direct_downloads WHERE job_id = ?").run(jobId);
  }

  loadHlsDownload(jobId: string): HlsDownloadCheckpoint | null {
    const row = this.db
      .prepare(
        `SELECT source_url, media_url, output_path, work_dir, fingerprint, completed, phase
         FROM hls_downloads
         WHERE job_id = ?`,
      )
      .get(jobId) as HlsDownloadRow | undefined;
    if (!row) return null;
    return restoreHlsDownloadCheckpoint(jobId, row);
  }

  saveHlsDownload(jobId: string, checkpoint: HlsDownloadCheckpoint): void {
    if (checkpoint.jobId !== jobId) {
      throw new Error("HLS checkpoint job ID mismatch");
    }
    this.db
      .prepare(
        `INSERT INTO hls_downloads (
           job_id, source_url, media_url, output_path, work_dir, fingerprint, completed, phase
         )
         VALUES (
           @job_id, @source_url, @media_url, @output_path, @work_dir, @fingerprint, @completed, @phase
         )
         ON CONFLICT(job_id) DO UPDATE SET
           source_url  = excluded.source_url,
           media_url   = excluded.media_url,
           output_path = excluded.output_path,
           work_dir    = excluded.work_dir,
           fingerprint = excluded.fingerprint,
           completed   = excluded.completed,
           phase       = excluded.phase`,
      )
      .run({
        job_id: jobId,
        source_url: checkpoint.sourceUrl,
        media_url: checkpoint.mediaUrl,
        output_path: checkpoint.outputPath,
        work_dir: checkpoint.workDir,
        fingerprint: checkpoint.fingerprint,
        completed: JSON.stringify(checkpoint.completed),
        phase: checkpoint.phase,
      });
  }

  deleteHlsDownload(jobId: string): void {
    this.db.prepare("DELETE FROM hls_downloads WHERE job_id = ?").run(jobId);
  }

  delete(id: string): void {
    this.db.transaction(() => {
      this.deleteDirectDownload(id);
      this.deleteHlsDownload(id);
      this.db.prepare("DELETE FROM jobs WHERE id = ?").run(id);
    })();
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

  loadAll(): Job[] {
    const rows = this.db
      .prepare("SELECT * FROM jobs ORDER BY created_at ASC")
      .all() as Row[];
    return rows.map((r) => {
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
    });
  }

  close(): void {
    this.db.close();
  }
}

export function restoreDirectDownloadCheckpoint(
  jobId: string,
  row: DirectDownloadRow,
): DirectDownloadCheckpoint | null {
  try {
    const parts = JSON.parse(row.parts) as unknown;
    if (
      !isHttpUrl(row.url) ||
      typeof row.temp_path !== "string" ||
      typeof row.output_path !== "string" ||
      !isOptionalString(row.etag) ||
      !isOptionalString(row.last_modified) ||
      !isOptionalByteCount(row.total_bytes) ||
      !isDirectDownloadParts(parts) ||
      (parts.length > 0 &&
        (row.total_bytes === null ||
          !areValidDownloadParts(parts, row.total_bytes))) ||
      (row.phase !== "downloading" && row.phase !== "published")
    ) {
      return null;
    }
    const checkpoint: DirectDownloadCheckpoint = {
      jobId,
      url: row.url,
      tempPath: row.temp_path,
      outputPath: row.output_path,
      etag: row.etag,
      lastModified: row.last_modified,
      totalBytes: row.total_bytes,
      parts,
      phase: row.phase,
    };
    validateDirectDownloadCheckpointPaths(checkpoint);
    return checkpoint;
  } catch {
    return null;
  }
}

export function restoreHlsDownloadCheckpoint(
  jobId: string,
  row: HlsDownloadRow,
): HlsDownloadCheckpoint | null {
  try {
    const completed = JSON.parse(row.completed) as unknown;
    if (
      !isHttpUrl(row.source_url) ||
      !isHttpUrl(row.media_url) ||
      typeof row.output_path !== "string" ||
      typeof row.work_dir !== "string" ||
      !/^[0-9a-f]{64}$/.test(row.fingerprint) ||
      !isStringArray(completed) ||
      completed.length > 100_000 ||
      !isHlsPhase(row.phase)
    ) {
      return null;
    }
    const checkpoint: HlsDownloadCheckpoint = {
      jobId,
      sourceUrl: row.source_url,
      mediaUrl: row.media_url,
      outputPath: row.output_path,
      workDir: row.work_dir,
      fingerprint: row.fingerprint,
      completed,
      phase: row.phase,
    };
    validateHlsDownloadCheckpointPaths(checkpoint);
    return checkpoint;
  } catch {
    return null;
  }
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function isOptionalString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isOptionalByteCount(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
  );
}

function isDirectDownloadParts(value: unknown): value is DirectDownloadPart[] {
  return (
    Array.isArray(value) &&
    value.every(
      (part) =>
        part !== null &&
        typeof part === "object" &&
        typeof part.index === "number" &&
        typeof part.start === "number" &&
        typeof part.end === "number" &&
        typeof part.downloaded === "number",
    )
  );
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((entry) => typeof entry === "string")
  );
}

function isHlsPhase(value: unknown): value is HlsDownloadCheckpoint["phase"] {
  return (
    value === "downloading" || value === "assembled" || value === "remuxed"
  );
}
