import type { JobsDb } from "./db";
import type { JobLogFiles } from "./job-log";
import { isTerminal, type Job, type JobState } from "./manager.types";

const LOG_TAIL_MAX = 200;
const PROGRESS_EMIT_INTERVAL_MS = 150;

type Emit = (channel: string, data: unknown) => void;
type ProgressThrottle = {
  lastEmitMs: number;
  timer: NodeJS.Timeout | null;
};

export class ManagerEvents {
  private readonly progressEmits = new Map<string, ProgressThrottle>();

  constructor(
    private readonly jobs: Map<string, Job>,
    private readonly emit: Emit,
    private readonly db: JobsDb | null,
    private readonly logFiles: JobLogFiles | null = null,
  ) {}

  emitProgress(id: string): void {
    let throttle = this.progressEmits.get(id);
    if (!throttle) {
      throttle = { lastEmitMs: 0, timer: null };
      this.progressEmits.set(id, throttle);
    }
    if (throttle.timer) return;
    const elapsed = Date.now() - throttle.lastEmitMs;
    if (elapsed >= PROGRESS_EMIT_INTERVAL_MS) {
      this.sendProgress(id, throttle);
      return;
    }
    throttle.timer = setTimeout(() => {
      throttle.timer = null;
      this.sendProgress(id, throttle);
    }, PROGRESS_EMIT_INTERVAL_MS - elapsed);
  }

  flushProgress(id: string): void {
    const throttle = this.progressEmits.get(id);
    if (!throttle) return;
    if (throttle.timer) {
      clearTimeout(throttle.timer);
      throttle.timer = null;
      this.sendProgress(id, throttle);
    }
    this.progressEmits.delete(id);
  }

  appendLog(id: string, line: string): void {
    const job = this.jobs.get(id);
    if (!job) return;
    job.logTail.push(line);
    this.logFiles?.append(id, line);
    if (job.logTail.length > LOG_TAIL_MAX) {
      job.logTail.splice(0, job.logTail.length - LOG_TAIL_MAX);
    }
    this.emit("job://log", { id, line });
  }

  setState(id: string, state: JobState, error: string | null): void {
    const job = this.jobs.get(id);
    if (job) {
      job.state = state;
      job.error = error;
      job.finishedAt = isTerminal(state) ? Date.now() : null;
      this.db?.upsert(job);
    }
    if (isTerminal(state) || state === "paused") void this.logFiles?.close(id);
    this.emitState(id, state, error);
  }

  emitState(id: string, state: JobState, error: string | null): void {
    const job = this.jobs.get(id);
    this.emit("job://state", {
      id,
      state,
      error,
      outputFile: job?.outputFile ?? null,
      queuePosition: job?.queuePosition ?? null,
      finishedAt: job?.finishedAt ?? null,
    });
  }

  emitPositions(positions: Array<[string, number | null]>): void {
    this.emit("job://positions", { positions });
  }

  emitAdded(jobs: Job[]): void {
    this.emit("job://added", { jobs });
  }

  private sendProgress(id: string, throttle: ProgressThrottle): void {
    const job = this.jobs.get(id);
    if (!job) return;
    throttle.lastEmitMs = Date.now();
    this.emit("job://progress", { id, progress: job.progress });
  }
}
