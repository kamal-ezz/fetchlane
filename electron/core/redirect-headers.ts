const CROSS_ORIGIN_SENSITIVE_HEADERS = [
  "authorization",
  "cookie",
  "origin",
  "proxy-authorization",
  "referer",
] as const;

export function redirectedHeaders(
  source: HeadersInit | undefined,
  previousUrl: string,
  nextUrl: string,
): Headers {
  const headers = new Headers(source);
  if (new URL(previousUrl).origin === new URL(nextUrl).origin) return headers;
  for (const name of CROSS_ORIGIN_SENSITIVE_HEADERS) headers.delete(name);
  return headers;
}
