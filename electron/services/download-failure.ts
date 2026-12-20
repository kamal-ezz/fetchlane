import {
  ACCESS_PROBLEMS,
  detectRestrictionKind,
  failureText,
} from "../extract/classify";

const MAX_AUTO_RETRY_ATTEMPTS = 3;
const AUTO_RETRY_BASE_DELAY_MS = 1500;
const RETRYABLE_FAILURE_PATTERNS = [
  /\b(?:timed out|time-out)\b/i,
  /\b(?:connection reset|connection refused|connection aborted)\b/i,
  /\bremote end closed connection\b/i,
  /\bnetwork is unreachable\b/i,
  /\btemporary failure in name resolution\b/i,
  /\b(?:tls|ssl).*(?:closed|reset|timed out|eof)\b/i,
  /\bproxy(?:error|\s+error)?\b/i,
  /\b(?:http|http error)\s*(?:408|409|425|429|500|502|503|504|521|522|524)\b/i,
  /\b(?:read|write)\s+error\b/i,
  /\bincomplete(?: read)?\b/i,
  /\bchunkedencodingerror\b/i,
  /\bfragment\b.*\b(?:failed|unavailable|error)\b/i,
  /\bfragment \d+ not found\b/i,
] as const;
const FRIENDLY_NETWORK_FAILURE_PATTERNS = [
  ...RETRYABLE_FAILURE_PATTERNS,
  /\b(?:getaddrinfo failed|name or service not known|network error|connection error)\b/i,
  /\b(?:http|http error)\s*5\d\d\b/i,
] as const;
const FAILURE_FALLBACK_MAX_LENGTH = 180;
const FAILURE_FALLBACK_PREFIX = "yt-dlp failed: ";
const RECENT_STDERR_MAX_LINES = 20;
const MEDIA_ACCESS_DENIED_PATTERN =
  /\bunable to download (?:video|audio) data:\s*HTTP Error 403\b/i;
// Retrying a job that failed with this message re-downloads from scratch,
// because the files left behind are what broke the merge.
export const MERGE_FAILURE_MESSAGE =
  "Merging or converting the downloaded media failed. The downloaded files may be incomplete; retry to download them again from scratch.";

export function classifyDownloadFailure(
  lastStderrLine: string | null,
  recentStderrLines: readonly string[] = [],
  exitCode: number | null = 1,
): string {
  const text = normalizedFailureText([
    ...recentStderrLines.slice(-RECENT_STDERR_MAX_LINES),
    lastStderrLine,
  ]);
  if (!text) {
    return exitCode === null
      ? "The download process stopped unexpectedly. Try again."
      : "yt-dlp exited with a download error. Try again.";
  }
  if (/\b(?:ffmpeg|ffprobe)\b[^.]*\bnot (?:found|installed)\b/.test(text)) {
    return "FFmpeg is required to finish this download. Install FFmpeg and try again.";
  }
  if (
    /\bconversion failed\b/.test(text) ||
    /\bpost[- ]?processing\b.*\b(?:error|failed|unable|could not)\b/.test(text)
  ) {
    return MERGE_FAILURE_MESSAGE;
  }
  const restrictionKind = detectRestrictionKind(text);
  if (restrictionKind === "drm") {
    return "This media uses DRM and cannot be downloaded by Fetchlane.";
  }
  if (
    /\b(?:not available|blocked)\b.*\b(?:country|region)\b/.test(text) ||
    /\b(?:country|region)\b.*\b(?:restriction|restricted|blocked|unavailable)\b/.test(
      text,
    ) ||
    /\bgeo(?:graphical)?(?: restriction|blocked|block)\b/.test(text)
  ) {
    return "This video is restricted in your region. Try a permitted region or another video.";
  }
  if (
    /\b(?:private|deleted|removed|terminated)\b/.test(text) ||
    /\b(?:video|content|page)\b.*\b(?:unavailable|does not exist|no longer available)\b/.test(
      text,
    ) ||
    /\b(?:unavailable|does not exist|no longer available)\b.*\b(?:video|content|page)\b/.test(
      text,
    )
  ) {
    return "This video is private, unavailable, or deleted. Verify the URL and access permissions.";
  }
  if (restrictionKind === "auth") {
    return "This site needs you to be signed in. Sign in with your browser, choose that browser under Settings → General → Browser sign-in, then try again.";
  }
  if (MEDIA_ACCESS_DENIED_PATTERN.test(lastStderrLine ?? "")) {
    return "The media server rejected this stream (HTTP 403). Retry to refresh its link, or download again with a different format.";
  }
  if (restrictionKind) {
    const { title, reason } = ACCESS_PROBLEMS[restrictionKind];
    return `${title}. ${reason}`;
  }
  if (
    /\b(?:no space left on device|disk full|not enough (?:free )?space|quota exceeded|errno\s*28)\b/.test(
      text,
    )
  ) {
    return "There is not enough disk space to save this download. Free space and try again.";
  }
  if (
    /\b(?:permission denied|read-only file system|file name too long|no such file or directory)\b/.test(
      text,
    ) ||
    /\b(?:cannot|could not|failed|unable)\s+(?:to\s+)?(?:open|write|save)\b.*\b(?:file|path|directory|destination|output)\b/.test(
      text,
    ) ||
    /\b(?:file|path|directory|destination|output)\b.*\b(?:cannot|could not|failed|unable)\s+(?:to\s+)?(?:open|write|save)\b/.test(
      text,
    )
  ) {
    return "Cannot save the download. Check that the destination exists and is writable, then try again.";
  }
  if (FRIENDLY_NETWORK_FAILURE_PATTERNS.some((pattern) => pattern.test(text))) {
    return "A temporary network problem interrupted the download. Check your connection and try again.";
  }
  if (
    /\b(?:unsupported url|no suitable extractor|not a valid url|extractor.*(?:not found|unsupported))\b/.test(
      text,
    ) ||
    /\b(?:requested|selected) format\b.*\bnot available\b/.test(text) ||
    /\bno (?:video|audio) formats? found\b/.test(text) ||
    /\bformat\b.*\bnot available\b/.test(text)
  ) {
    return "This URL or format is not supported. Try another URL or choose a different format.";
  }
  return conciseFailureFallback(
    lastStderrLine ?? recentStderrLines[recentStderrLines.length - 1] ?? null,
  );
}

export function automaticRetryAttempts(retries: number): number {
  if (!Number.isFinite(retries) || retries <= 0) return 0;
  return Math.min(MAX_AUTO_RETRY_ATTEMPTS, Math.floor(retries));
}

export function retryDelayMs(attempt: number): number {
  return AUTO_RETRY_BASE_DELAY_MS * 2 ** (Math.max(1, Math.floor(attempt)) - 1);
}

export function retryableFailureReason(
  exitCode: number | null,
  lastLine: string | null,
  recentLines: string[],
): string | null {
  if (exitCode === 0) return null;
  // Starting yt-dlp again re-extracts the source URL and obtains fresh media links.
  // Ordinary 403 responses still require user action instead of automatic retries.
  if (MEDIA_ACCESS_DENIED_PATTERN.test(lastLine ?? "")) {
    return "media URL rejected (HTTP 403)";
  }
  const text = failureText(
    [lastLine, ...recentLines.slice(-12)].filter(Boolean).join("\n"),
  );
  if (!text) return exitCode === null ? "download process crashed" : null;
  for (const pattern of RETRYABLE_FAILURE_PATTERNS) {
    if (pattern.test(text)) return "temporary network issue";
  }
  return exitCode === null ? "download process crashed" : null;
}

function normalizedFailureText(lines: readonly (string | null)[]): string {
  return failureText(
    lines
      .filter((line): line is string => Boolean(line?.trim()))
      .map(stripAnsiAndControlChars)
      .join("\n")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

function conciseFailureFallback(line: string | null): string {
  const cleaned = stripAnsiAndControlChars(line ?? "")
    .replace(/^\s*(?:error\s*:\s*)+/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "yt-dlp exited with non-zero status";
  const limit = FAILURE_FALLBACK_MAX_LENGTH - FAILURE_FALLBACK_PREFIX.length;
  const detail =
    cleaned.length > limit
      ? `${cleaned.slice(0, limit - 3).trimEnd()}...`
      : cleaned;
  return `${FAILURE_FALLBACK_PREFIX}${detail}`;
}

function stripAnsiAndControlChars(text: string): string {
  return text
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ");
}
