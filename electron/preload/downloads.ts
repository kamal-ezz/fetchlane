import { invoke } from "./ipc";

export const downloadsBridge = {
  probeUrl: (url: string) => invoke("probe-url", url),
  loadThumbnail: (url: string) => invoke("load-thumbnail", url),
  enqueue: (spec: unknown) => invoke("enqueue", spec),
  enqueueMany: (specs: unknown[]) => invoke("enqueue-many", specs),
  pause: (id: string) => invoke("pause", id),
  pauseAll: () => invoke("pause-all"),
  retry: (id: string) => invoke("retry", id),
  resume: (id: string) => invoke("resume", id),
  cancel: (id: string) => invoke("cancel", id),
  remove: (id: string) => invoke("remove", id),
  openJobLog: (id: string) => invoke("open-job-log", id),
  historyPage: (query: string, offset: number, limit: number) =>
    invoke("history-page", query, offset, limit),
  completedDuplicateCounts: (specs: unknown[]) =>
    invoke("completed-duplicate-counts", specs),
  listJobs: () => invoke("list-jobs"),
  reorderQueue: (ids: string[]) => invoke("reorder-queue", ids),
  clearTerminalHistory: () => invoke("clear-terminal-history"),
  setHistoryRetention: (days: number) => invoke("set-history-retention", days),
  storageCheck: (directory: string, requiredBytes: number | null) =>
    invoke("storage-check", directory, requiredBytes),
  setMaxConcurrent: (value: number) => invoke("set-max-concurrent", value),
  setNetworkOptions: (options: unknown) =>
    invoke("set-network-options", options),
};
