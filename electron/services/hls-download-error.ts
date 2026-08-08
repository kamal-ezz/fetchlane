export class HlsFallbackError extends Error {}

export function isHlsFallbackError(error: unknown): error is HlsFallbackError {
  return error instanceof HlsFallbackError;
}
