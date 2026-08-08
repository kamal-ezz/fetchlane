const RATE_UNITS: Readonly<Record<string, number>> = {
  "": 1,
  k: 1024,
  m: 1024 ** 2,
  g: 1024 ** 3,
  t: 1024 ** 4,
};

export function supportsNativeDirectNetwork(
  rateLimit: string,
  proxy: string,
): boolean {
  try {
    parseDirectRateLimit(rateLimit);
    parseDirectProxyUrl(proxy);
    return true;
  } catch {
    return false;
  }
}

export function parseDirectRateLimit(value: string): number | null {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  const match = /^(\d+(?:\.\d+)?)([kmgt]?)(?:b)?$/.exec(normalized);
  if (!match) throw new Error("unsupported rate limit");
  const bytesPerSecond = Number(match[1]) * RATE_UNITS[match[2]];
  if (
    !Number.isFinite(bytesPerSecond) ||
    bytesPerSecond < 1 ||
    bytesPerSecond > Number.MAX_SAFE_INTEGER
  ) {
    throw new Error("unsupported rate limit");
  }
  return Math.floor(bytesPerSecond);
}

export function parseDirectProxyUrl(value: string): URL | null {
  const normalized = value.trim();
  if (!normalized) return null;
  const proxyUrl = new URL(normalized);
  if (
    (proxyUrl.protocol !== "http:" && proxyUrl.protocol !== "https:") ||
    !proxyUrl.hostname ||
    proxyUrl.pathname !== "/" ||
    proxyUrl.search ||
    proxyUrl.hash
  ) {
    throw new Error("unsupported proxy");
  }
  return proxyUrl;
}
