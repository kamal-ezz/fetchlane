import { spawn, ChildProcess } from "child_process";
import { randomUUID } from "crypto";
import type { YtdlpBin } from "./ytdlp";
import { JobsDb, isTerminal } from "./db";

const PROGRESS_PREFIX = "PROGRESS|";
export const PROGRESS_TEMPLATE =
  "PROGRESS|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.speed)s|%(progress.eta)s";
const LOG_TAIL_MAX = 200;

export type JobState =
  | "queued"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export interface Progress {
  downloadedBytes: number | null;
  totalBytes: number | null;
  speedBps: number | null;
  etaSeconds: number | null;
  percent: number | null;
}

export interface JobSpec {
  url: string;
  format: string | null;
  outputTemplate: string | null;
  outputDir: string;
  presetId: string | null;
  extraArgs: string[];
  title: string | null;
  playlistItems: string | null;
}

export interface NetworkOptions {
  rateLimit: string;
  retries: number;
  concurrentFragments: number;
  proxy: string;
}

export interface Job {
  id: string;
  spec: JobSpec;
  state: JobState;
  progress: Progress;
  error: string | null;
  logTail: string[];
  outputFile: string | null;
  createdAt: number;
  finishedAt: number | null;
}

function emptyProgress(): Progress {
  return {
    downloadedBytes: null,
    totalBytes: null,
    speedBps: null,
    etaSeconds: null,
    percent: null,
  };
}

export function parseProgressLine(line: string): Progress | null {
  if (!line.startsWith(PROGRESS_PREFIX)) return null;
  const parts = line.slice(PROGRESS_PREFIX.length).split("|");
  const parseNum = (s: string): number | null => {
    const t = s.trim();
    if (!t || t === "NA" || t === "None") return null;
    const n = Number(t);
    return isNaN(n) ? null : n;
  };
  const dl = parseNum(parts[0] ?? "");
  const total = parseNum(parts[1] ?? "");
  const speed = parseNum(parts[2] ?? "");
  const eta = parseNum(parts[3] ?? "");
  const percent =
    dl !== null && total !== null && total > 0 ? (dl / total) * 100 : null;
  return {
    downloadedBytes: dl,
    totalBytes: total,
    speedBps: speed,
    etaSeconds: eta,
    percent,
  };
}

// yt-dlp emits lines like:
//   [download] Destination: /path/to/file.mp4
//   [Merger] Merging formats into "/path/to/file.mp4"
//   [ExtractAudio] Destination: /path/to/file.mp3
//   [Fixup...] ...
// The last one wins so the final merged/extracted file is preferred.
export function parseOutputPath(line: string): string | null {
  const m =
    /^\[(?:download|ExtractAudio|VideoConvertor)\]\s+Destination:\s+(.+)$/.exec(
      line,
    ) ?? /^\[Merger\]\s+Merging formats into\s+"?(.+?)"?\s*$/.exec(line);
  return m ? m[1].trim() : null;
}

type Emit = (channel: string, data: unknown) => void;

interface RunningJob {
  proc: ChildProcess;
  paused: boolean;
  cancelled: boolean;
}

export class Manager {
  private jobs = new Map<string, Job>();
  private running = new Map<string, RunningJob>();
  private queue: string[] = [];
  private maxConcurrent: number;
  private activeCount = 0;
  private ytdlp: YtdlpBin;
  private emit: Emit;
  private db: JobsDb | null;
  private downloadArchivePath: string | null = null;
  private useDownloadArchive = false;
  private network: NetworkOptions = {
    rateLimit: "",
    retries: 10,
    concurrentFragments: 1,
    proxy: "",
  };

  constructor(
    ytdlp: YtdlpBin,
    maxConcurrent: number,
    emit: Emit,
    db: JobsDb | null = null,
  ) {
    this.ytdlp = ytdlp;
    this.maxConcurrent = maxConcurrent;
    this.emit = emit;
    this.db = db;
    if (db) {
      for (const j of db.loadAll()) {
        this.jobs.set(j.id, j);
      }
    }
  }

  setDownloadArchive(enabled: boolean, archivePath: string): void {
    this.useDownloadArchive = enabled;
    this.downloadArchivePath = archivePath;
  }

  setNetworkOptions(opts: Partial<NetworkOptions>): void {
    this.network = {
      rateLimit: opts.rateLimit ?? this.network.rateLimit,
      retries:
        typeof opts.retries === "number" && opts.retries >= 0
          ? Math.floor(opts.retries)
          : this.network.retries,
      concurrentFragments:
        typeof opts.concurrentFragments === "number" &&
        opts.concurrentFragments >= 1
          ? Math.floor(opts.concurrentFragments)
          : this.network.concurrentFragments,
      proxy: opts.proxy ?? this.network.proxy,
    };
  }

  setCookiesFromBrowser(browser: string | null): void {
    this.ytdlp.setCookiesFromBrowser(browser);
  }

  setMaxConcurrent(n: number): void {
    if (!Number.isFinite(n) || n < 1) return;
    this.maxConcurrent = Math.floor(n);
    this.tick();
  }

  listJobs(): Job[] {
    return [...this.jobs.values()];
  }

  enqueue(spec: JobSpec): string {
    const job: Job = {
      id: randomUUID(),
      spec,
      state: "queued",
      progress: emptyProgress(),
      error: null,
      logTail: [],
      outputFile: null,
      createdAt: Date.now(),
      finishedAt: null,
    };
    this.jobs.set(job.id, job);
    this.queue.push(job.id);
    this.emitState(job.id, "queued", null);
    this.tick();
    return job.id;
  }

  pause(id: string): void {
    const rj = this.running.get(id);
    if (!rj || rj.paused) return;
    if (process.platform !== "win32") {
      rj.proc.kill("SIGSTOP");
    }
    rj.paused = true;
    this.setJobState(id, "paused", null);
  }

  resume(id: string): void {
    const rj = this.running.get(id);
    if (!rj || !rj.paused) return;
    if (process.platform !== "win32") {
      rj.proc.kill("SIGCONT");
    }
    rj.paused = false;
    this.setJobState(id, "running", null);
  }

  cancel(id: string): void {
    const rj = this.running.get(id);
    if (rj) {
      rj.cancelled = true;
      rj.proc.kill("SIGKILL");
      return;
    }
    const idx = this.queue.indexOf(id);
    if (idx >= 0) this.queue.splice(idx, 1);
    this.setJobState(id, "cancelled", null);
  }

  remove(id: string): void {
    this.cancel(id);
    this.jobs.delete(id);
    this.db?.delete(id);
  }

  retry(id: string): string {
    const job = this.jobs.get(id);
    if (!job) throw new Error("Job not found");
    if (job.state === "running" || job.state === "paused") {
      throw new Error("Cannot retry an active job");
    }
    return this.enqueue({ ...job.spec, extraArgs: [...job.spec.extraArgs] });
  }

  private tick(): void {
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const id = this.queue.shift()!;
      this.activeCount++;
      this.runJob(id).finally(() => {
        this.activeCount--;
        this.tick();
      });
    }
  }

  private async runJob(id: string): Promise<void> {
    const job = this.jobs.get(id);
    if (!job) return;

    let binPath: string;
    try {
      const info = await this.ytdlp.ensure(false);
      binPath = info.path;
    } catch (e) {
      this.setJobState(id, "failed", `yt-dlp not available: ${e}`);
      return;
    }

    const spec = job.spec;
    const args: string[] = [
      "--newline",
      "--no-colors",
      "--progress",
      "--progress-template",
      PROGRESS_TEMPLATE,
      "--no-simulate",
      "-P",
      spec.outputDir,
    ];
    if (spec.format) args.push("-f", spec.format);
    if (spec.outputTemplate) args.push("-o", spec.outputTemplate);
    if (spec.playlistItems && spec.playlistItems.trim()) {
      args.push("--playlist-items", spec.playlistItems.trim());
    }
    for (const a of this.ytdlp.cookiesArgs()) args.push(a);
    if (this.useDownloadArchive && this.downloadArchivePath) {
      args.push("--download-archive", this.downloadArchivePath);
    }
    if (this.network.rateLimit.trim()) {
      args.push("--limit-rate", this.network.rateLimit.trim());
    }
    if (this.network.proxy.trim()) {
      args.push("--proxy", this.network.proxy.trim());
    }
    args.push("--retries", String(this.network.retries));
    args.push("--fragment-retries", String(this.network.retries));
    if (this.network.concurrentFragments > 1) {
      args.push("-N", String(this.network.concurrentFragments));
    }
    for (const a of spec.extraArgs) args.push(a);
    args.push(spec.url);

    const proc = spawn(binPath, args, { stdio: ["ignore", "pipe", "pipe"] });
    const rj: RunningJob = { proc, paused: false, cancelled: false };
    this.running.set(id, rj);
    this.setJobState(id, "running", null);

    let stdoutBuf = "";
    let lastStderrLine: string | null = null;
    proc.stdout!.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString();
      const lines = stdoutBuf.split("\n");
      stdoutBuf = lines.pop()!;
      for (const line of lines) this.handleLine(id, line);
    });

    let stderrBuf = "";
    proc.stderr!.on("data", (chunk: Buffer) => {
      stderrBuf += chunk.toString();
      const lines = stderrBuf.split("\n");
      stderrBuf = lines.pop()!;
      for (const line of lines) {
        const normalized = this.handleLine(id, line);
        if (normalized && !parseProgressLine(normalized)) {
          lastStderrLine = normalized;
        }
      }
    });

    const exitCode = await new Promise<number | null>((resolve) => {
      proc.on("close", (code) => resolve(code));
      proc.on("error", () => resolve(null));
    });

    this.running.delete(id);
    if (stdoutBuf) this.handleLine(id, stdoutBuf);
    if (stderrBuf) {
      const normalized = this.handleLine(id, stderrBuf);
      if (normalized && !parseProgressLine(normalized)) {
        lastStderrLine = normalized;
      }
    }

    const finalState: JobState = rj.cancelled
      ? "cancelled"
      : exitCode === 0
        ? "completed"
        : "failed";
    const err =
      finalState === "failed"
        ? (lastStderrLine ?? "yt-dlp exited with non-zero status")
        : null;
    this.setJobState(id, finalState, err);
  }

  private handleLine(id: string, raw: string): string | null {
    const job = this.jobs.get(id);
    if (!job) return null;
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (!line.trim()) return null;
    const progress = parseProgressLine(line);
    if (progress) {
      job.progress = progress;
      this.emit("job://progress", { id, progress });
    } else {
      const outPath = parseOutputPath(line);
      if (outPath) job.outputFile = outPath;
      job.logTail.push(line);
      if (job.logTail.length > LOG_TAIL_MAX) {
        job.logTail.splice(0, job.logTail.length - LOG_TAIL_MAX);
      }
      this.emit("job://log", { id, line });
    }
    return line;
  }

  private setJobState(id: string, state: JobState, error: string | null): void {
    const job = this.jobs.get(id);
    if (job) {
      job.state = state;
      job.error = error;
      if (isTerminal(state)) {
        job.finishedAt = Date.now();
        this.db?.upsertTerminal(job);
      }
    }
    this.emitState(id, state, error);
  }

  private emitState(id: string, state: JobState, error: string | null): void {
    const job = this.jobs.get(id);
    this.emit("job://state", {
      id,
      state,
      error,
      outputFile: job?.outputFile ?? null,
    });
  }
}
