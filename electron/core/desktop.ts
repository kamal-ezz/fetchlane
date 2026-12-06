import type { Job } from "../shared/job.types";

export interface DesktopNotificationContent {
  title: string;
  body: string;
}

export function notificationForJob(
  job: Job,
): DesktopNotificationContent | null {
  const label =
    job.spec.title?.trim() || URL.parse(job.spec.url)?.hostname || "Download";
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
