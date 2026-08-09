import type { ChildProcess } from "node:child_process";
import type { StreamProgressTracker } from "./download-progress";

export interface RunningJob {
  proc: ChildProcess | null;
  abortController: AbortController | null;
  pauseRequested: boolean;
  cancelRequested: boolean;
  retryTimer: NodeJS.Timeout | null;
  wakeRetryWait: (() => void) | null;
  forceKillTimer: NodeJS.Timeout | null;
  attempt: number;
  tracker: StreamProgressTracker;
}
