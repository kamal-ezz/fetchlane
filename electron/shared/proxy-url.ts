export function parseProxyUrl(value: string): URL | null {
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
