import { Notification } from "electron";
import type { Manager } from "../services/manager";
import { notificationForJob } from "../core/desktop";
import type { MainWindowController } from "./main-window";

const MAX_BODY_LENGTH = 300;

export interface JobNotifierOptions {
  window: MainWindowController;
  manager: () => Manager | null;
  iconPath: string;
}

export interface JobNotifier {
  setEnabled(enabled: boolean): void;
  notifyStateChange(data: unknown): void;
}

export function createJobNotifier(options: JobNotifierOptions): JobNotifier {
  let enabled = true;

  return {
    setEnabled(next) {
      enabled = next;
    },
    notifyStateChange(data) {
      if (!enabled || !Notification.isSupported()) return;
      if (!data || typeof data !== "object") return;

      const event = data as { id?: unknown; state?: unknown };
      if (typeof event.id !== "string") return;
      if (event.state !== "completed" && event.state !== "failed") return;

      const job = options
        .manager()
        ?.listJobs()
        .find((candidate) => candidate.id === event.id);
      if (!job) return;

      const content = notificationForJob(job);
      if (!content) return;

      const notification = new Notification({
        title: content.title,
        body: content.body.slice(0, MAX_BODY_LENGTH),
        icon: options.iconPath,
      });
      notification.on("click", () => options.window.show());
      notification.show();
    },
  };
}
