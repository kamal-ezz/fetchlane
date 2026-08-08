import { safeStorage } from "electron";
import { isValidRequestContextToken } from "../core/request-context-token";

const TOKEN_PREFIX = "v1:";
const MAX_HEADER_CHARS = 64 * 1024;
const REPLAY_HEADERS = new Set([
  "authorization",
  "cookie",
  "origin",
  "referer",
  "user-agent",
]);

interface StoredRequestContext {
  version: 1;
  url: string;
  headers: Record<string, string>;
}

export interface DirectRequestContext {
  origin: string;
  headers: Headers;
}

export function sealRequestContext(
  url: string,
  requestHeaders: Readonly<Record<string, string>>,
): string | null {
  const normalizedUrl = normalizeRequestUrl(url);
  const headers = pickRequestContextHeaders(requestHeaders);
  if (!normalizedUrl || !Object.keys(headers).length || !hasSecureStorage()) {
    return null;
  }
  try {
    const payload: StoredRequestContext = {
      version: 1,
      url: normalizedUrl,
      headers,
    };
    const encrypted = safeStorage.encryptString(JSON.stringify(payload));
    return `${TOKEN_PREFIX}${encrypted.toString("base64")}`;
  } catch {
    return null;
  }
}

export function openRequestContext(
  token: string | undefined,
  requestUrl: string,
): DirectRequestContext | null {
  if (!token) return null;
  if (!isValidRequestContextToken(token) || !hasSecureStorage()) {
    throw new Error("The saved browser request context is not available.");
  }
  try {
    const encrypted = Buffer.from(token.slice(TOKEN_PREFIX.length), "base64");
    const payload = parseStoredContext(
      JSON.parse(safeStorage.decryptString(encrypted)) as unknown,
    );
    if (payload.url !== normalizeRequestUrl(requestUrl)) {
      throw new Error("URL mismatch");
    }
    return {
      origin: new URL(payload.url).origin,
      headers: new Headers(payload.headers),
    };
  } catch {
    throw new Error("The saved browser request context is invalid or expired.");
  }
}

function hasSecureStorage(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  return (
    process.platform !== "linux" ||
    !["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend())
  );
}

function parseStoredContext(value: unknown): StoredRequestContext {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("invalid context");
  }
  const record = value as Record<string, unknown>;
  if (
    record.version !== 1 ||
    typeof record.url !== "string" ||
    !record.headers ||
    typeof record.headers !== "object" ||
    Array.isArray(record.headers)
  ) {
    throw new Error("invalid context");
  }
  const url = normalizeRequestUrl(record.url);
  if (!url || url !== record.url) throw new Error("invalid URL");
  const rawHeaders = record.headers as Record<string, unknown>;
  const headers: Record<string, string> = {};
  for (const [name, headerValue] of Object.entries(rawHeaders)) {
    if (typeof headerValue !== "string") throw new Error("invalid header");
    headers[name] = headerValue;
  }
  const sanitized = pickRequestContextHeaders(headers);
  if (Object.keys(sanitized).length !== Object.keys(headers).length) {
    throw new Error("invalid headers");
  }
  return { version: 1, url, headers: sanitized };
}

export function pickRequestContextHeaders(
  input: Readonly<Record<string, unknown>>,
): Record<string, string> {
  const headers: Record<string, string> = {};
  let totalChars = 0;
  for (const [rawName, rawValue] of Object.entries(input)) {
    const name = rawName.toLowerCase();
    if (!REPLAY_HEADERS.has(name) || typeof rawValue !== "string") continue;
    const value = rawValue.trim();
    if (!value) continue;
    totalChars += name.length + value.length;
    if (totalChars > MAX_HEADER_CHARS) return {};
    headers[name] = value;
  }
  return headers;
}

function normalizeRequestUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}
