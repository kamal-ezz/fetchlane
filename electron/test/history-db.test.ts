// @vitest-environment node
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { JobsDb } from "../services/db";
import { Manager } from "../services/manager";
import type { YtdlpBin } from "../services/ytdlp";
import type { Job } from "../services/manager.types";

const directories: string[] = [];
const databases: JobsDb[] = [];
function database() {
  const dir = mkdtempSync(join(tmpdir(), "fetchlane-history-"));
  directories.push(dir);
  const db = new JobsDb(dir);
  databases.push(db);
  return db;
}
function job(id: string, state: Job["state"] = "completed", at = 100): Job {
  return {
    id,
    state,
    spec: {
      url: `https://example.com/${id}`,
      title: id,
      outputDir: tmpdir(),
      format: null,
      outputTemplate: null,
      presetId: null,
      playlistItems: null,
      extraArgs: [],
    },
    progress: {
      downloadedBytes: 10,
      totalBytes: 10,
      totalBytesEstimate: null,
      speedBps: null,
      etaSeconds: null,
      percent: 100,
    },
    error: null,
    logTail: [],
    outputFile: null,
    queuePosition: null,
    createdAt: at,
    finishedAt: state === "queued" ? null : at,
  };
}
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
  for (const dir of directories.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
describe("database history", () => {
  it("pages in a stable order, searches literal text, and loads only active jobs", () => {
    const db = database();
    db.upsertMany(
      Array.from({ length: 61 }, (_, i) =>
        job(`video-${String(i).padStart(3, "0")}`),
      ),
    );
    db.upsert(job("pending", "queued"));
    const first = db.historyPage("", 0, 25);
    const second = db.historyPage("", 25, 25);
    expect(first.total).toBe(61);
    expect(first.jobs).toHaveLength(25);
    expect(
      new Set([...first.jobs, ...second.jobs].map((item) => item.id)).size,
    ).toBe(50);
    expect(first.jobs[0].id).toBe("video-060");
    expect(db.loadAll(false).map((item) => item.id)).toEqual(["pending"]);
    expect(db.historyPage("VIDEO-060", 0, 25).matched).toBe(1);
    expect(db.historyPage("%", 0, 25).matched).toBe(0);
    expect(db.historyPage("' OR 1=1 --", 0, 25).matched).toBe(0);
  });
  it("migrates populated databases without losing duplicate detection", () => {
    const dir = mkdtempSync(join(tmpdir(), "fetchlane-legacy-"));
    directories.push(dir);
    const old = new Database(join(dir, "jobs.db"));
    old.exec(
      "CREATE TABLE jobs (id TEXT PRIMARY KEY, spec TEXT NOT NULL, state TEXT NOT NULL, error TEXT, output_file TEXT, total_bytes INTEGER, created_at INTEGER NOT NULL, finished_at INTEGER)",
    );
    const saved = job("legacy");
    old
      .prepare(
        "INSERT INTO jobs (id, spec, state, created_at, finished_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        saved.id,
        JSON.stringify(saved.spec),
        saved.state,
        saved.createdAt,
        saved.finishedAt,
      );
    old.close();
    const db = new JobsDb(dir);
    databases.push(db);
    expect(db.completedDuplicateCount(saved.spec)).toBe(1);
    expect(db.historyPage("legacy", 0, 25).jobs[0].id).toBe("legacy");
  });

  it("searches Unicode titles case-insensitively", () => {
    const db = database();
    const saved = job("accented");
    saved.spec.title = "ÉTÉ À PARIS";
    db.upsert(saved);
    expect(db.historyPage("été", 0, 25).matched).toBe(1);
  });

  it("finds duplicates beyond the visible page and retries an archived job", () => {
    const db = database();
    const completed = job("old");
    db.upsert(completed);
    db.upsert(job("failed", "failed"));
    const manager = new Manager({} as YtdlpBin, 0, () => {}, db);
    expect(manager.listJobs()).toEqual([]);
    expect(manager.completedDuplicateCounts([completed.spec])).toEqual([1]);
    manager.retry("failed");
    expect(manager.listActiveJobs().map((item) => item.id)).toEqual(["failed"]);
    expect(manager.historyPage("", 0, 25).total).toBe(1);
    expect(manager.clearTerminalHistory()).toBe(1);
    expect(db.get("failed")?.state).toBe("queued");
  });
});
