export const MAX_REQUEST_CONTEXT_CHARS = 128 * 1024;

export function isValidRequestContextToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_REQUEST_CONTEXT_CHARS &&
    /^v1:[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}
