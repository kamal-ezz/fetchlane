import * as fs from "fs";
import * as path from "path";

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const JOB_ID_RE = /^[A-Za-z0-9-]{1,64}$/;

interface OpenLog {
  stream: fs.WriteStream;
  bytes: number;
  truncated: boolean;
}

// Full per-job logs on disk. The in-memory tail only keeps the last few
// hundred lines and is dropped for completed jobs, which is not enough to
// explain a failure after the fact.
export class JobLogFiles {
  private readonly open = new Map<string, OpenLog>();

  constructor(
    private readonly directory: string,
    private readonly maxBytes = DEFAULT_MAX_BYTES,
  ) {
    fs.mkdirSync(directory, { recursive: true });
  }

  pathFor(id: string): string {
    if (!JOB_ID_RE.test(id)) throw new Error("Invalid job id");
    return path.join(this.directory, `${id}.log`);
  }

  existingPath(id: string): string | null {
    const file = this.pathFor(id);
    return fs.existsSync(file) ? file : null;
  }

  append(id: string, line: string, at: Date = new Date()): void {
    const log = this.openLog(id);
    if (!log || log.truncated) return;
    let text = `${timestamp(at)} ${line}\n`;
    if (log.bytes + Buffer.byteLength(text) > this.maxBytes) {
      log.truncated = true;
      text = `${timestamp(at)} [fetchlane] log size limit reached; further lines are not recorded\n`;
    }
    log.bytes += Buffer.byteLength(text);
    log.stream.write(text);
  }

  close(id: string): Promise<void> {
    const log = this.open.get(id);
    if (!log) return Promise.resolve();
    this.open.delete(id);
    return new Promise((resolve) => log.stream.end(resolve));
  }

  remove(id: string): void {
    void this.close(id);
    try {
      fs.rmSync(this.pathFor(id), { force: true });
    } catch (error) {
      console.error(`Failed to delete log for job ${id}:`, error);
    }
  }

  private openLog(id: string): OpenLog | null {
    const existing = this.open.get(id);
    if (existing) return existing;
    let file: string;
    try {
      file = this.pathFor(id);
    } catch {
      return null;
    }
    let bytes = 0;
    try {
      bytes = fs.statSync(file).size;
    } catch {
      bytes = 0;
    }
    const stream = fs.createWriteStream(file, { flags: "a" });
    stream.on("error", (error) => {
      console.error(`Failed to write log for job ${id}:`, error);
      this.open.delete(id);
    });
    const log = { stream, bytes, truncated: bytes >= this.maxBytes };
    this.open.set(id, log);
    return log;
  }
}

function timestamp(at: Date): string {
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}.${pad(at.getMilliseconds(), 3)}`;
}
