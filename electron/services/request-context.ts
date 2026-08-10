import { randomBytes } from "node:crypto";
import { safeStorage } from "electron";
import { isValidRequestContextToken } from "../core/request-context-token";

const TOKEN_PREFIX = "v1:";
const MAX_HEADER_CHARS = 64 * 1024;
const MAX_MEMORY_CONTEXTS = 512;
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

const memoryContexts = new Map<string, StoredRequestContext>();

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
  if (!normalizedUrl || !Object.keys(headers).length) {
    return null;
  }
  const payload: StoredRequestContext = {
    version: 1,
    url: normalizedUrl,
    headers,
  };
  if (!hasSecureStorage()) return storeMemoryContext(payload);
  try {
    const encrypted = safeStorage.encryptString(JSON.stringify(payload));
    return `${TOKEN_PREFIX}${encrypted.toString("base64")}`;
  } catch {
    return storeMemoryContext(payload);
  }
}

export function openRequestContext(
  token: string | undefined,
  requestUrl: string,
): DirectRequestContext | null {
  if (!token) return null;
  if (!isValidRequestContextToken(token)) {
    throw new Error("The saved browser request context is not available.");
  }
  const memoryContext = memoryContexts.get(token);
  if (memoryContext) {
    try {
      return openStoredContext(memoryContext, requestUrl);
    } catch {
      throw new Error(
        "The saved browser request context is invalid or expired.",
      );
    }
  }
  if (!hasSecureStorage()) {
    throw new Error("The saved browser request context is not available.");
  }
  try {
    const encrypted = Buffer.from(token.slice(TOKEN_PREFIX.length), "base64");
    const payload = parseStoredContext(
      JSON.parse(safeStorage.decryptString(encrypted)) as unknown,
    );
    return openStoredContext(payload, requestUrl);
  } catch {
    throw new Error("The saved browser request context is invalid or expired.");
  }
}

function storeMemoryContext(payload: StoredRequestContext): string {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64")}`;
  memoryContexts.set(token, payload);
  if (memoryContexts.size > MAX_MEMORY_CONTEXTS) {
    const oldestToken = memoryContexts.keys().next().value;
    if (oldestToken) memoryContexts.delete(oldestToken);
  }
  return token;
}

function openStoredContext(
  payload: StoredRequestContext,
  requestUrl: string,
): DirectRequestContext {
  if (payload.url !== normalizeRequestUrl(requestUrl)) {
    throw new Error("URL mismatch");
  }
  return {
    origin: new URL(payload.url).origin,
    headers: new Headers(payload.headers),
  };
}

function hasSecureStorage(): boolean {
  if (!safeStorage?.isEncryptionAvailable?.()) return false;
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
