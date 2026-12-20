import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { JobsDb } from "../services/db";
import { Manager } from "../services/manager";
import type { YtdlpBin } from "../services/ytdlp";
import type { Job } from "../shared/job.types";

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
  it("keeps rejected batches out of the scheduler and renderer", () => {
    const db = database();
    const raw = new Database(join(directories.at(-1)!, "jobs.db"));
    raw.exec(
      "CREATE TRIGGER reject_second BEFORE INSERT ON jobs WHEN NEW.queue_position=1 BEGIN SELECT RAISE(ABORT,'write error'); END",
    );
    raw.close();
    const events: string[] = [];
    const manager = new Manager(
      {} as YtdlpBin,
      0,
      (channel) => events.push(channel),
      db,
    );
    expect(() =>
      manager.enqueueMany([job("first").spec, job("second").spec]),
    ).toThrow("write error");
    expect(manager.listJobs()).toEqual([]);
    expect(manager.queuedIds()).toEqual([]);
    expect(db.loadActive()).toEqual([]);
    expect(events).toEqual([]);
    const id = manager.enqueue(job("accepted").spec);
    expect(manager.queuedIds()).toEqual([id]);
    expect(db.get(id)?.queuePosition).toBe(0);
  });

  it("recognizes a pending merge retry saved before the restart column existed", () => {
    const db = database();
    const saved = job("legacy-retry", "queued");
    saved.logTail = [
      "[fetchlane] run started: https://example.com/video",
      "[fetchlane] retry requested; re-downloading from scratch because the previous merge failed",
      "[fetchlane] resume requested",
    ];
    db.upsert(saved);
    expect(db.get(saved.id)?.restart).toBe("fresh");
    saved.logTail.push("[fetchlane] run started: https://example.com/video");
    db.upsert(saved);
    expect(db.get(saved.id)?.restart).toBeUndefined();
  });

  it("keeps rejected legacy specs in history without retrying placeholders", () => {
    const db = database();
    const saved = job("unrestorable", "queued");
    saved.spec.outputDir = "invalid";
    db.upsert(saved);
    const manager = new Manager({} as YtdlpBin, 0, () => {}, db);
    expect(() => manager.retry(saved.id)).toThrow("Edit the download");
    expect(manager.queuedIds()).toEqual([]);
    expect(manager.historyPage("", 0, 10).jobs[0]?.state).toBe("failed");
  });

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
    expect(db.loadActive().map((item) => item.id)).toEqual(["pending"]);
    expect(db.historyPage("VIDEO-060", 0, 25).matched).toBe(1);
    expect(db.historyPage("%", 0, 25).matched).toBe(0);
    expect(db.historyPage("' OR 1=1 --", 0, 25).matched).toBe(0);
  });
  it("searches Unicode titles case-insensitively", () => {
    const db = database();
    const saved = job("accented");
    saved.spec.title = "ÉTÉ À PARIS";
    db.upsert(saved);
    expect(db.historyPage("été", 0, 25).matched).toBe(1);
  });

  it("searches each history field without matching across fields", () => {
    const db = database();
    const failed = job("broken", "failed");
    failed.error = "HTTP Error 403";
    failed.spec.collection = {
      sourceUrl: "https://example.com/list",
      title: "Road Trip",
      index: 1,
      total: 2,
    };
    db.upsert(failed);
    expect(db.historyPage("403", 0, 25).matched).toBe(1);
    expect(db.historyPage("road trip", 0, 25).matched).toBe(1);
    expect(db.historyPage("example.com/broken", 0, 25).matched).toBe(1);
    expect(db.historyPage("broken\nhttps", 0, 25).matched).toBe(0);
    expect(db.historyPage("brokenhttps", 0, 25).matched).toBe(0);
  });

  it("keeps literal search matches in sync through retries, renames and removal", () => {
    const db = database();
    const saved = job("mutable", "failed");
    saved.spec.title = 'A "quoted" OR title';
    db.upsert(saved);
    expect(db.historyPage('"quoted" OR', 0, 25).matched).toBe(1);
    db.upsert({ ...saved, state: "queued" });
    expect(db.historyPage("quoted", 0, 25).matched).toBe(0);
    saved.spec.title = "Changed";
    db.upsert(saved);
    expect(db.historyPage("quoted", 0, 25).matched).toBe(0);
    expect(db.historyPage("changed", 0, 25).matched).toBe(1);
    db.delete(saved.id);
    db.upsert(job("replacement"));
    expect(db.historyPage("changed", 0, 25).matched).toBe(0);
  });

  it("finds duplicates beyond the visible page and retries an archived job", async () => {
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
    expect(await manager.clearTerminalHistory()).toBe(1);
    expect(db.get("failed")?.state).toBe("queued");
  });

  it("prunes an archived conversion workspace without deleting a published file", async () => {
    const db = database();
    const outputDir = directories.at(-1)!;
    const saved = job("old-conversion", "failed", 50);
    saved.spec.outputDir = outputDir;
    saved.spec.extraArgs = ["--recode-video", "mp4"];
    const workspace = join(outputDir, `.fetchlane-${saved.id}`);
    mkdirSync(workspace);
    writeFileSync(join(workspace, "video.mp4"), "staged media");
    const published = join(outputDir, "other.mp4");
    writeFileSync(published, "existing media");
    db.upsert(saved);

    const manager = new Manager({} as YtdlpBin, 0, () => {}, db);
    expect(await manager.pruneTerminalHistory(60)).toBe(1);
    expect(db.get(saved.id)).toBeUndefined();
    expect(existsSync(workspace)).toBe(false);
    expect(readFileSync(published, "utf8")).toBe("existing media");
  });

  it("upgrades a database written before schema versioning", () => {
    const dir = mkdtempSync(join(tmpdir(), "fetchlane-history-"));
    directories.push(dir);
    const saved = job("legacy");
    const raw = new Database(join(dir, "jobs.db"));
    raw.exec(`CREATE TABLE jobs (
      id TEXT PRIMARY KEY, spec TEXT NOT NULL, state TEXT NOT NULL,
      error TEXT, output_file TEXT, total_bytes INTEGER,
      created_at INTEGER NOT NULL, finished_at INTEGER
    )`);
    raw
      .prepare(
        "INSERT INTO jobs (id, spec, state, created_at, finished_at) VALUES (?, ?, 'completed', 100, 100)",
      )
      .run(saved.id, JSON.stringify(saved.spec));
    raw.close();

    const db = new JobsDb(dir);
    databases.push(db);
    expect(db.historyPage("", 0, 25).jobs.map((item) => item.id)).toEqual([
      "legacy",
    ]);
    expect(db.historyPage("legacy", 0, 25).matched).toBe(1);
    expect(db.completedDuplicateCount(saved.spec)).toBe(1);
    db.upsert(job("queued-after-upgrade", "queued"));
    expect(db.loadActive().map((item) => item.id)).toEqual([
      "queued-after-upgrade",
    ]);
  });
});
