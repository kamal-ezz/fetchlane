import {
  directDownloadHttpError,
  type DownloadResponse,
} from "./direct-download-http";

export class HlsFallbackError extends Error {}

export function isHlsFallbackError(error: unknown): error is HlsFallbackError {
  return error instanceof HlsFallbackError;
}

export async function hlsDownloadHttpError(
  response: DownloadResponse,
): Promise<Error> {
  if (response.status !== 401 && response.status !== 403) {
    return directDownloadHttpError(response);
  }
  await response.body?.cancel();
  return new HlsFallbackError(
    `The HLS server rejected the browser session with HTTP ${response.status}.`,
  );
}
