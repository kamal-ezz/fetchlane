import { existsSync } from "node:fs";
import { Notification, shell } from "electron";
import type { Manager } from "../services/manager";
import { notificationForJob } from "../core/desktop";
import type { MainWindowController } from "./main-window";
import type { StateEvt } from "../shared/ipc";

const MAX_BODY_LENGTH = 300;

export interface JobNotifierOptions {
  window: MainWindowController;
  manager: () => Manager | null;
  iconPath: string;
}

export interface JobNotifier {
  setEnabled(enabled: boolean): void;
  notifyStateChange(event: StateEvt): void;
  notify(title: string, body: string): void;
}

// Opens the file's folder if the file still exists, or else the app.
function revealOrShow(
  file: string | null | undefined,
  window: JobNotifierOptions["window"],
): void {
  if (file && existsSync(file)) {
    shell.showItemInFolder(file);
    return;
  }
  window.show();
}

export function createJobNotifier(options: JobNotifierOptions): JobNotifier {
  let enabled = true;

  // Clicking opens the given file's folder, or else the app.
  function show(title: string, body: string, file?: string | null): void {
    if (!enabled || !Notification.isSupported()) return;
    const notification = new Notification({
      title,
      body: body.slice(0, MAX_BODY_LENGTH),
      icon: options.iconPath,
    });
    notification.on("click", () => revealOrShow(file, options.window));
    notification.show();
  }

  return {
    setEnabled(next) {
      enabled = next;
    },
    notify: (title, body) => show(title, body),
    notifyStateChange(event) {
      if (event.state !== "completed" && event.state !== "failed") return;

      const job = options
        .manager()
        ?.listJobs()
        .find((candidate) => candidate.id === event.id);
      if (!job) return;

      const content = notificationForJob(job);
      if (content)
        show(
          content.title,
          content.body,
          job.state === "completed" ? job.outputFile : null,
        );
    },
  };
}
