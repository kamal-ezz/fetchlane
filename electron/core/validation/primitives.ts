import * as path from "node:path";

const ALLOWED_COOKIE_BROWSERS = new Set([
  "firefox",
  "chrome",
  "chromium",
  "brave",
  "edge",
  "opera",
  "vivaldi",
]);

export function asString(value: unknown, name: string): string {
  if (typeof value !== "string") throw new Error(`${name} must be a string`);
  if (value.includes("\0")) throw new Error(`${name} cannot contain NUL bytes`);
  return value;
}

export function asOptionalString(value: unknown, name: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  return asString(value, name);
}

export function asLimitedString(
  value: unknown,
  name: string,
  maxLength: number,
): string {
  const parsed = asString(value, name);
  if (parsed.length > maxLength) {
    throw new Error(`${name} exceeds the maximum length of ${maxLength}`);
  }
  return parsed;
}

export function asLimitedOptionalString(
  value: unknown,
  name: string,
  maxLength: number,
): string | null {
  if (value === null || value === undefined || value === "") return null;
  return asLimitedString(value, name, maxLength);
}

export function asId(value: unknown): string {
  const id = asString(value, "id").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error("id is not a valid job id");
  }
  return id;
}

export function asBrowser(value: unknown): string | null {
  const browser = asOptionalString(value, "browser");
  if (browser !== null && !ALLOWED_COOKIE_BROWSERS.has(browser)) {
    throw new Error(`Unsupported browser: ${browser}`);
  }
  return browser;
}

export function asPositiveInt(value: unknown, name: string, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${name} must be a number`);
  }
  if (!Number.isInteger(value)) throw new Error(`${name} must be an integer`);
  if (value < 1 || value > max) {
    throw new Error(`${name} must be between 1 and ${max}`);
  }
  return value;
}

export function asNonNegativeInt(
  value: unknown,
  name: string,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${name} must be a number`);
  }
  if (!Number.isInteger(value)) throw new Error(`${name} must be an integer`);
  if (value < 0 || value > max) {
    throw new Error(`${name} must be between 0 and ${max}`);
  }
  return value;
}

export function asPath(value: unknown, name: string): string {
  const parsed = asString(value, name).trim();
  if (!parsed) throw new Error(`${name} is required`);
  if (!path.isAbsolute(parsed)) throw new Error(`${name} must be an absolute path`);
  return parsed;
}

export function asHttpUrl(value: unknown, name: string): string {
  const input = asString(value, name).trim();
  if (!input) throw new Error(`${name} is required`);
  if (input.length > 8 * 1024) throw new Error(`${name} is too long`);
  if (/[\x00-\x1f\x7f]/.test(input)) {
    throw new Error(`${name} contains control characters`);
  }
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error(`${name} must be a valid URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${name} must use http or https`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${name} cannot contain a username or password`);
  }
  return parsed.toString();
}

export function asUrl(value: unknown): string {
  return asHttpUrl(value, "url");
}

export function asRecord(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function rejectUnknownFields(
  value: Record<string, unknown>,
  name: string,
  allowed: ReadonlySet<string>,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`${name}.${key} is not supported`);
  }
}

export function hasOwn(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}
