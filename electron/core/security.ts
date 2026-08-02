import * as path from "path";

const APP_SCHEME = "app:";
const APP_HOST = "localhost";

function parseUrl(value: string): URL | null {
  if (value !== value.trim() || /[\u0000-\u001f\u007f]/.test(value))
    return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function hasExactOrigin(candidate: URL, trusted: URL): boolean {
  return (
    candidate.protocol === trusted.protocol &&
    candidate.hostname.toLowerCase() === trusted.hostname.toLowerCase() &&
    candidate.port === trusted.port &&
    candidate.username === "" &&
    candidate.password === ""
  );
}

export function isTrustedAppUrl(value: string): boolean {
  const url = parseUrl(value);
  return (
    !!url &&
    url.protocol === APP_SCHEME &&
    url.hostname.toLowerCase() === APP_HOST &&
    url.port === "" &&
    url.username === "" &&
    url.password === ""
  );
}

export function isTrustedRendererUrl(
  value: string,
  devOrigin: string | null,
): boolean {
  if (isTrustedAppUrl(value)) return true;
  if (!devOrigin) return false;

  const candidate = parseUrl(value);
  const trusted = parseUrl(devOrigin);
  return !!candidate && !!trusted && hasExactOrigin(candidate, trusted);
}

export function isHttpOrHttpsUrl(value: string): boolean {
  const url = parseUrl(value);
  return !!url && (url.protocol === "http:" || url.protocol === "https:");
}

export function isPathInside(baseDir: string, candidatePath: string): boolean {
  const relative = path.relative(
    path.resolve(baseDir),
    path.resolve(candidatePath),
  );
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
}

function getRawPathname(value: string): string {
  const authorityStart = value.indexOf("//") + 2;
  let authorityEnd = value.length;
  for (const separator of ["/", "?", "#"]) {
    const index = value.indexOf(separator, authorityStart);
    if (index !== -1 && index < authorityEnd) authorityEnd = index;
  }
  if (value[authorityEnd] !== "/") return "/";

  let pathEnd = value.length;
  for (const separator of ["?", "#"]) {
    const index = value.indexOf(separator, authorityEnd);
    if (index !== -1 && index < pathEnd) pathEnd = index;
  }
  return value.slice(authorityEnd, pathEnd);
}

export function resolveAppProtocolPath(
  requestUrl: string,
  buildDir: string,
): string | null {
  if (!isTrustedAppUrl(requestUrl)) return null;

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(getRawPathname(requestUrl));
  } catch {
    return null;
  }
  if (decodedPath.includes("\0")) return null;

  const normalizedPath = decodedPath.replace(/\\/g, "/");
  const segments = normalizedPath.split("/");
  if (segments.some((segment) => segment === "..")) return null;

  let relativePath = normalizedPath.replace(/^\/+/, "");
  if (!relativePath) relativePath = "index.html";

  const root = path.resolve(buildDir);
  const candidate = path.resolve(root, relativePath);
  return isPathInside(root, candidate) ? candidate : null;
}
