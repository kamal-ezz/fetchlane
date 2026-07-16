export const PROBE_FETCH_TIMEOUT_MS = 10_000;
export const PROBE_MAX_BODY_BYTES = 5 * 1024 * 1024;

/**
 * fetch() with a hard timeout covering the whole request, including body
 * consumption. Probe targets are untrusted; a stalling server must not hang
 * the extraction pipeline.
 */
export function probeFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, {
    ...init,
    signal: AbortSignal.timeout(PROBE_FETCH_TIMEOUT_MS),
  });
}

/**
 * Read a response body as text, truncating past maxBytes so an untrusted
 * server cannot stream unbounded data into main-process memory. Media
 * sources and metadata live near the top of a page, so truncation is safe
 * for probing.
 */
export async function readBodyCapped(
  response: Response,
  maxBytes: number = PROBE_MAX_BODY_BYTES,
): Promise<string> {
  const body = response.body;
  if (!body) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        const keep = value.byteLength - (total - maxBytes);
        text += decoder.decode(value.subarray(0, keep), { stream: true });
        await reader.cancel();
        break;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return text + decoder.decode();
}
