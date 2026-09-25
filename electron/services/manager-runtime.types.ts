import type { ChildProcess } from "node:child_process";
import type { StreamProgressTracker } from "./download-progress";

export interface RunningJob {
  proc: ChildProcess | null;
  pauseRequested: boolean;
  cancelRequested: boolean;
  retryTimer: NodeJS.Timeout | null;
  wakeRetryWait: (() => void) | null;
  forceKillTimer: NodeJS.Timeout | null;
  attempt: number;
  // Set for the first attempt after a merge failure; later attempts resume.
  forceOverwrites: boolean;
  tracker: StreamProgressTracker;
}
