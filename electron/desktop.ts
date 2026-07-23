import type { Job } from "./manager";
import { isHttpOrHttpsUrl } from "./security";

export interface DesktopNotificationContent {
  title: string;
  body: string;
}

const MAX_CLIPBOARD_URL_LENGTH = 8_192;

export function extractClipboardUrl(text: string): string | null {
  const value = text.trim();
  if (!value || value.length > MAX_CLIPBOARD_URL_LENGTH) return null;
  if (!isHttpOrHttpsUrl(value)) return null;
  return new URL(value).toString();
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
