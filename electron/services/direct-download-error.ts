import { HostResolutionError } from "../core/url-security";

export class DirectDownloadError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

export function isRetryableDirectDownloadError(error: unknown): boolean {
  if (error instanceof DirectDownloadError) return error.retryable;
  if (error instanceof HostResolutionError) return true;
  if (error instanceof DOMException) {
    return error.name === "TimeoutError";
  }
  return error instanceof TypeError;
}
