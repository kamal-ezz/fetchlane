import { assertSafeProbeUrl } from "../core/url-security";
import { redirectedHeaders } from "../core/redirect-headers";
import { fetch as undiciFetch, type Dispatcher } from "undici";
import { DirectDownloadError } from "./direct-download-error";
import { filenameFromResponse } from "./direct-download-file";
import type { HlsRequestSession } from "./hls-download.types";
import type { DirectRequestContext } from "./request-context";

const MAX_REDIRECTS = 5;
const PROBE_TIMEOUT_MS = 15_000;
const USER_AGENT = "Fetchlane/0.1 (+direct-download)";
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

type TransportResponse =
  | globalThis.Response
  | Awaited<ReturnType<typeof undiciFetch>>;

export interface DownloadResponse {
  status: number;
  headers: TransportResponse["headers"];
  body: TransportResponse["body"];
  url: string;
}

export interface SourceProbe {
  url: string;
  totalBytes: number | null;
  etag: string | null;
  lastModified: string | null;
  acceptsRanges: boolean;
  filename: string;
}

export async function probeDirectDownloadSource(
  url: string,
  signal: AbortSignal,
  requestContext: DirectRequestContext | null,
  dispatcher: Dispatcher,
): Promise<SourceProbe> {
  const headers = directDownloadHeaders(url, requestContext);
  headers.set("Range", "bytes=0-0");
  const response = await fetchDirectDownload(
    url,
    headers,
    AbortSignal.any([signal, AbortSignal.timeout(PROBE_TIMEOUT_MS)]),
    dispatcher,
  );
  if (response.status !== 200 && response.status !== 206) {
    throw await directDownloadHttpError(response);
  }
  const range = parseContentRange(response.headers.get("content-range"));
  const acceptsRanges = response.status === 206 && range?.start === 0;
  const totalBytes = acceptsRanges
    ? (range.total ?? null)
    : parseByteCount(response.headers.get("content-length"));
  const filename = filenameFromResponse(response, response.url || url);
  await response.body?.cancel();
  return {
    url: response.url || url,
    totalBytes,
    etag: response.headers.get("etag"),
    lastModified: response.headers.get("last-modified"),
    acceptsRanges,
    filename,
  };
}

export async function fetchDirectDownload(
  url: string,
  initialHeaders: Headers,
  signal: AbortSignal,
  dispatcher: Dispatcher,
  requestSession?: HlsRequestSession,
): Promise<DownloadResponse> {
  let currentUrl = await assertSafeProbeUrl(url);
  let headers = new Headers(initialHeaders);
  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
    const init = {
      method: "GET",
      headers: Object.fromEntries(headers.entries()),
      redirect: "manual",
      signal,
    } as const;
    const response = requestSession
      ? await requestSession.fetch(currentUrl, init)
      : await undiciFetch(currentUrl, { ...init, dispatcher });
    if (!REDIRECT_STATUSES.has(response.status)) {
      return {
        status: response.status,
        headers: response.headers,
        body: response.body,
        url: currentUrl,
      };
    }
    const location = response.headers.get("location");
    if (!location) return response;
    if (redirectCount === MAX_REDIRECTS) {
      await response.body?.cancel();
      throw new DirectDownloadError(
        `The download followed more than ${MAX_REDIRECTS} redirects.`,
        false,
      );
    }
    const nextUrl = await assertSafeProbeUrl(
      new URL(location, currentUrl).toString(),
    );
    headers = redirectedHeaders(headers, currentUrl, nextUrl);
    await response.body?.cancel();
    currentUrl = nextUrl;
  }
  throw new DirectDownloadError("Download redirect handling failed.", false);
}

export function directDownloadHeaders(
  url: string,
  requestContext: DirectRequestContext | null,
  fallbackUserAgent = USER_AGENT,
): Headers {
  const headers = new Headers(requestContext?.headers);
  if (requestContext && new URL(url).origin !== requestContext.origin) {
    headers.delete("authorization");
    headers.delete("cookie");
  }
  headers.set("Accept", "*/*");
  headers.set("Accept-Encoding", "identity");
  headers.set("Cache-Control", "no-cache");
  if (!headers.has("User-Agent")) {
    headers.set("User-Agent", fallbackUserAgent);
  }
  return headers;
}

export async function hlsDownloadHeaders(
  url: string,
  requestContext: DirectRequestContext | null,
  requestSession?: HlsRequestSession,
): Promise<Headers> {
  const headers = directDownloadHeaders(
    url,
    requestContext,
    requestSession?.userAgent,
  );
  if (requestSession) {
    headers.delete("Cookie");
    headers.delete("Origin");
  }
  return headers;
}

export async function validatePartialResponse(
  response: DownloadResponse,
  expectedStart: number,
): Promise<void> {
  if (response.status !== 206) {
    await response.body?.cancel();
    throw new DirectDownloadError(
      `The server rejected the resume request with HTTP ${response.status}.`,
      response.status === 200 ||
        response.status === 416 ||
        isRetryableStatus(response.status),
    );
  }
  const range = parseContentRange(response.headers.get("content-range"));
  if (!range || range.start !== expectedStart) {
    await response.body?.cancel();
    throw new DirectDownloadError(
      "The server returned an unexpected byte range while resuming.",
      false,
    );
  }
}

export async function validateRangeResponse(
  response: DownloadResponse,
  expectedStart: number,
  expectedEnd: number,
  expectedTotal: number,
): Promise<void> {
  await validatePartialResponse(response, expectedStart);
  const range = parseContentRange(response.headers.get("content-range"));
  if (range?.end !== expectedEnd || range.total !== expectedTotal) {
    await response.body?.cancel();
    throw new DirectDownloadError(
      "The server returned an unexpected range boundary.",
      false,
    );
  }
}

export async function validateExactRangeResponse(
  response: DownloadResponse,
  expectedStart: number,
  expectedEnd: number,
): Promise<void> {
  await validatePartialResponse(response, expectedStart);
  const range = parseContentRange(response.headers.get("content-range"));
  if (range?.end !== expectedEnd) {
    await response.body?.cancel();
    throw new DirectDownloadError(
      "The server returned an unexpected range boundary.",
      false,
    );
  }
}

export function responseTotalBytes(
  response: DownloadResponse,
  offset: number,
): number | null {
  const range = parseContentRange(response.headers.get("content-range"));
  if (range?.total !== null && range?.total !== undefined) return range.total;
  const length = parseByteCount(response.headers.get("content-length"));
  return length === null ? null : offset + length;
}

export async function directDownloadHttpError(
  response: DownloadResponse,
): Promise<DirectDownloadError> {
  await response.body?.cancel();
  return new DirectDownloadError(
    `Direct download failed with HTTP ${response.status}.`,
    isRetryableStatus(response.status),
  );
}

function parseContentRange(value: string | null): {
  start: number;
  end: number;
  total: number | null;
} | null {
  if (!value) return null;
  const match = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(value.trim());
  if (!match) return null;
  const start = parseByteCount(match[1]);
  const end = parseByteCount(match[2]);
  const total = match[3] === "*" ? null : parseByteCount(match[3]);
  if (
    start === null ||
    end === null ||
    end < start ||
    (total !== null && end >= total)
  ) {
    return null;
  }
  return { start, end, total };
}

function parseByteCount(value: string | null | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}
