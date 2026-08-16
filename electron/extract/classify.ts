export type RestrictionKind = "drm" | "auth" | "blocked";

const DRM_PATTERN =
  /\b(?:drm|widevine|fairplay|playready|license server)\b|\bencrypted[- ]media\b/i;

const AUTH_PATTERN =
  /\b(?:login|log ?in|sign ?in|authentication|authenticated|cookies?|private video|subscription required)\b|\bmembers?[- ]only\b|\bage[- ]restricted\b|\bconfirm your age\b|\blogin to continue\b/i;

const BLOCKED_PATTERN =
  /\b(?:captcha|cloudflare|forbidden|access denied|too many requests|automated requests?|unusual traffic|bot detection|bot verification)\b|\brate[- ]?limit(?:ed)?\b|\bhttp(?: error)?\s*(?:403|429)\b/i;

export function detectRestrictionKind(
  normalizedText: string,
): RestrictionKind | null {
  if (DRM_PATTERN.test(normalizedText)) return "drm";
  if (AUTH_PATTERN.test(normalizedText)) return "auth";
  if (BLOCKED_PATTERN.test(normalizedText)) return "blocked";
  return null;
}
