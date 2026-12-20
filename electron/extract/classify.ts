// The same diagnosis is used when checking a link and running a download.
const rateLimitAdvice =
  "Pause other downloads from this site and wait before you try again.";

export const ACCESS_PROBLEMS = {
  forbidden: {
    title: "Request denied (HTTP 403)",
    reason:
      "Check that the original video page plays in your browser. If it requires sign-in, select that browser under Settings → General → Browser sign-in.",
  },
  rateLimit: { title: "Too many requests", reason: rateLimitAdvice },
  http429: { title: "Too many requests (HTTP 429)", reason: rateLimitAdvice },
  verification: {
    title: "Browser verification required",
    reason:
      "Open the original page in your browser to check access. The site may not allow downloads through Fetchlane.",
  },
  proxyAuth: {
    title: "Proxy authentication required",
    reason:
      "Check your proxy address and credentials under Settings → Network → Proxy.",
  },
  denied: {
    title: "Access denied",
    reason:
      "Check that the original page plays in your browser and that you have permission to view it.",
  },
} as const;

export type RestrictionKind = "drm" | "auth" | keyof typeof ACCESS_PROBLEMS;

// yt-dlp echoes input links in errors, including "Unsupported URL". Words
// in a path or query say nothing about the server's response.
export function failureText(message: string): string {
  return message.replace(/\bhttps?:\/\/\S+/gi, "[URL]").toLowerCase();
}

const DRM_PATTERN =
  /\b(?:drm|widevine|fairplay|playready|license server)\b|\bencrypted[- ]media\b/i;

const AUTH_PATTERN =
  /\b(?:login|log ?in|sign ?in|authentication|authenticated|cookies?|private video|subscription required)\b|\bmembers?[- ]only\b|\bage[- ]restricted\b|\bconfirm your age\b|\blogin to continue\b/i;

export function detectRestrictionKind(text: string): RestrictionKind | null {
  if (DRM_PATTERN.test(text)) return "drm";
  if (/\b(?:http(?: error)?\s*407|proxy authentication required)\b/i.test(text))
    return "proxyAuth";
  if (/\bhttp(?: error)?\s*429\b/i.test(text)) return "http429";
  if (/\b(?:too many requests|rate[- ]?limit(?:ed)?)\b/i.test(text))
    return "rateLimit";
  if (AUTH_PATTERN.test(text) || /\bhttp(?: error)?\s*401\b/i.test(text))
    return "auth";
  if (
    /\b(?:captcha|bot detection|bot verification|unusual traffic|automated requests?|cloudflare (?:challenge|verification))\b/i.test(
      text,
    )
  )
    return "verification";
  if (/\bhttp(?: error)?\s*403\b/i.test(text)) return "forbidden";
  if (/\b(?:cloudflare|forbidden|access denied)\b/i.test(text)) return "denied";
  return null;
}
