import { isBlockedHostname } from "../../electron/core/host-security";

export function httpUrlError(value: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    return "Enter a complete HTTP or HTTPS URL.";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "Enter a complete HTTP or HTTPS URL.";
  }
  if (
    parsed.username ||
    parsed.password ||
    value.length > 8 * 1024 ||
    isBlockedHostname(parsed.hostname)
  ) {
    return "Use a public URL. Local, private-network, and credential-bearing URLs are blocked.";
  }
  return null;
}

export function isHttpUrl(value: string): boolean {
  return httpUrlError(value) === null;
}
