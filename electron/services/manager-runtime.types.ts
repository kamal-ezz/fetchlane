import type { ChildProcess } from "node:child_process";
import type { StreamProgressTracker } from "./download-progress";

export interface RunningJob {
  proc: ChildProcess | null;
  controller: AbortController;
  refresh: boolean;
  pauseRequested: boolean;
  cancelRequested: boolean;
  retryTimer: NodeJS.Timeout | null;
  wakeRetryWait: (() => void) | null;
  forceKillTimer: NodeJS.Timeout | null;
  tracker: StreamProgressTracker;
}
