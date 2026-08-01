export const PROBE_FETCH_TIMEOUT_MS = 10_000;
export const PROBE_MAX_BODY_BYTES = 5 * 1024 * 1024;

export function probeFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, {
    ...init,
    signal: AbortSignal.timeout(PROBE_FETCH_TIMEOUT_MS),
  });
}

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
