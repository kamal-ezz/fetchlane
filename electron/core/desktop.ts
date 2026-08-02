import type { Job } from "../services/manager.types";

export interface DesktopNotificationContent {
  title: string;
  body: string;
}

export function notificationForJob(
  job: Job,
): DesktopNotificationContent | null {
  const label = job.spec.title?.trim() || hostname(job.spec.url) || "Download";
  if (job.state === "completed") {
    return {
      title: "Download complete",
      body: label,
    };
  }
  if (job.state === "failed") {
    return {
      title: "Download failed",
      body: job.error ? `${label}: ${job.error}` : label,
    };
  }
  return null;
}

function hostname(value: string): string | null {
  try {
    return new URL(value).hostname || null;
  } catch {
    return null;
  }
}
