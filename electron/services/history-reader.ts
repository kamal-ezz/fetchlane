import { Worker } from "node:worker_threads";
import { join } from "node:path";
import type { HistoryPage } from "./db";

export interface HistoryRequest {
  id: number;
  query: string;
  offset: number;
  limit: number;
}

export type HistoryResponse = { id: number } & (
  | { page: HistoryPage }
  | { error: string }
);

// One read-only connection, opened lazily. The writer and scheduler stay on
// the main thread, and no incognito job is sent to the worker.
export class HistoryReader {
  private worker?: Worker;
  private sequence = 0;
  private pending = new Map<
    number,
    { resolve: (page: HistoryPage) => void; reject: (cause: Error) => void }
  >();

  constructor(private readonly file: string) {}

  read(query: string, offset: number, limit: number): Promise<HistoryPage> {
    this.worker ??= this.start();
    const worker = this.worker;
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ id, query, offset, limit } satisfies HistoryRequest);
    });
  }

  private start(): Worker {
    const worker = new Worker(join(__dirname, "history-worker.js"), {
      workerData: this.file,
    });
    worker.on("message", (reply: HistoryResponse) => {
      const request = this.pending.get(reply.id);
      this.pending.delete(reply.id);
      if ("error" in reply) request?.reject(new Error(reply.error));
      else request?.resolve(reply.page);
    });
    worker.on("error", (error) =>
      this.fail(
        worker,
        error instanceof Error ? error : new Error(String(error)),
      ),
    );
    worker.on("exit", () =>
      this.fail(worker, new Error("History reader stopped.")),
    );
    return worker;
  }

  private fail(worker: Worker, cause: Error) {
    if (this.worker !== worker) return;
    this.worker = undefined;
    for (const request of this.pending.values()) request.reject(cause);
    this.pending.clear();
  }

  close(): void {
    if (this.worker) void this.worker.terminate();
  }
}
