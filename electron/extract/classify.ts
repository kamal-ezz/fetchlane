export type RestrictionKind = "drm" | "auth" | "blocked";

const DRM_PATTERN =
  /\b(?:drm|widevine|fairplay|playready|license server)\b|\bencrypted[- ]media\b/i;

const AUTH_PATTERN =
  /\b(?:login|log ?in|sign ?in|authentication|authenticated|cookies?|private video|subscription required)\b|\bmembers?[- ]only\b|\bage[- ]restricted\b|\bconfirm your age\b|\blogin to continue\b/i;

const BLOCKED_PATTERN =
  /\b(?:captcha|cloudflare|forbidden|access denied|too many requests|automated requests?|unusual traffic|bot detection|bot verification)\b|\brate[- ]?limit(?:ed)?\b|\bhttp(?: error)?\s*(?:403|429)\b/i;

const DOCUMENT_DRM_PATTERN =
  /\b(?:widevine|fairplay|playready|clearkey)\b|\bcom\.widevine\.alpha\b|\bcom\.apple\.fps\b|\bcom\.microsoft\.playready\b|\brequestmediakeysystemaccess\b|\bencrypted[- ]media\b/i;

const DOCUMENT_AUTH_PATTERN =
  /\b(?:please\s+)?(?:log ?in|sign ?in)\s+to\s+(?:continue|watch|view|see|access)\b|\byou must be (?:logged|signed) ?in\b|\b(?:members?|subscribers?)[- ]only\b|\b(?:subscription|membership) (?:is )?required\b|\brequires a (?:subscription|membership)\b|\bage[- ]restricted\b|\bconfirm your age\b|\bprivate video\b|\bthis video is private\b/i;

const DOCUMENT_BLOCKED_PATTERN =
  /\battention required\b|\bchecking your browser\b|\bcf[-_](?:chl|browser[-_]verification)\b|\bcloudflare ray id\b|\benable javascript and cookies to continue\b|\bverify (?:you are|that you are) (?:human|a human)\b|\bare you a robot\b|\baccess denied\b|\b403 forbidden\b|\btoo many requests\b|\brate limit exceeded\b|\bunusual traffic\b|\bbot detection\b/i;

export function detectRestrictionKind(
  normalizedText: string,
): RestrictionKind | null {
  if (DRM_PATTERN.test(normalizedText)) return "drm";
  if (AUTH_PATTERN.test(normalizedText)) return "auth";
  if (BLOCKED_PATTERN.test(normalizedText)) return "blocked";
  return null;
}

export function detectDocumentRestriction(
  html: string,
): RestrictionKind | null {
  if (DOCUMENT_DRM_PATTERN.test(html)) return "drm";
  if (DOCUMENT_AUTH_PATTERN.test(html)) return "auth";
  if (DOCUMENT_BLOCKED_PATTERN.test(html)) return "blocked";
  return null;
}
