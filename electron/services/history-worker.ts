import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";
import { readHistory } from "./db";
import type { HistoryRequest, HistoryResponse } from "./history-reader";

const db = new Database(workerData, { readonly: true });
db.pragma("query_only = ON");
db.function("casefold", { deterministic: true }, (value: unknown) =>
  typeof value === "string" ? value.toLowerCase() : "",
);
const read = db.transaction(({ query, offset, limit }: HistoryRequest) =>
  readHistory(db, query, offset, limit),
);

parentPort!.on("message", (request: HistoryRequest) => {
  const { id } = request;
  try {
    parentPort!.postMessage({
      id,
      page: read(request),
    } satisfies HistoryResponse);
  } catch (error) {
    parentPort!.postMessage({
      id,
      error: String(error),
    } satisfies HistoryResponse);
  }
});
