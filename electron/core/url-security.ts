import { lookup } from "node:dns/promises";
import {
  ipFamily,
  isBlockedHostname,
  isPublicIpAddress,
  normalizedHostname,
} from "./host-security";

export { isPublicIpAddress } from "./host-security";

const MAX_PROBE_URL_LENGTH = 8 * 1024;
const PROBE_DNS_TIMEOUT_MS = 5_000;

type HostResolver = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<readonly { address: string; family: number }[]>;

// A hostname that cannot be resolved right now is an infrastructure failure and
// is safe to retry. Every other rejection here is a security decision and is not.
export class HostResolutionError extends Error {}

export function parseProbeUrl(value: string): URL {
  if (value.length > MAX_PROBE_URL_LENGTH) {
    throw new Error("URL is too long.");
  }
  if (value !== value.trim() || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error("URL contains invalid whitespace or control characters.");
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("Enter a complete HTTP or HTTPS URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only HTTP and HTTPS URLs can be probed.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URLs containing usernames or passwords are blocked.");
  }

  const hostname = normalizedHostname(parsed.hostname);
  if (!hostname) throw new Error("URL must include a hostname.");
  if (isBlockedHostname(hostname)) {
    throw new Error("Local and private network URLs are blocked.");
  }
  return parsed;
}

export async function assertSafeProbeUrl(
  value: string,
  resolveHost: HostResolver = lookup,
): Promise<string> {
  const parsed = parseProbeUrl(value);
  const hostname = normalizedHostname(parsed.hostname);
  if (ipFamily(hostname) === 0) {
    let addresses: readonly { address: string; family: number }[];
    try {
      addresses = await resolveWithTimeout(
        resolveHost(hostname, { all: true, verbatim: true }),
      );
    } catch {
      throw new HostResolutionError("The URL hostname could not be resolved.");
    }
    if (!addresses.length)
      throw new HostResolutionError("The URL hostname could not be resolved.");
    if (addresses.some(({ address }) => !isPublicIpAddress(address))) {
      throw new Error(
        "The URL resolves to a local or private network address.",
      );
    }
  }
  return parsed.toString();
}

async function resolveWithTimeout<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("DNS lookup timed out.")),
      PROBE_DNS_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
