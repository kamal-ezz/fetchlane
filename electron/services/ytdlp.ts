import {
  findExecutableOnPath,
  spawnAndCapture,
  type ProcessSpawner,
} from "../core/process-utils";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createHash } from "node:crypto";

export interface YtdlpInfo {
  path: string;
  version: string;
  source: "system";
}

export interface ProbeFormat {
  formatId: string;
  ext: string | null;
  resolution: string | null;
  fps: number | null;
  vcodec: string | null;
  acodec: string | null;
  filesize: number | null;
  filesizeApprox: number | null;
  tbr: number | null;
  abr: number | null;
  note: string | null;
}

export interface ProbeEntry {
  url: string;
  title: string | null;
  duration: number | null;
  thumbnail: string | null;
  uploader: string | null;
}

export interface ProbeResult {
  kind: "video" | "playlist";
  title: string | null;
  uploader: string | null;
  duration: number | null;
  thumbnail: string | null;
  formats: ProbeFormat[];
  entries: ProbeEntry[];
  originalUrl: string;
}

const PROBE_TIMEOUT_MS = 60_000;
const VERSION_TIMEOUT_MS = 10_000;
const MAX_PROBE_OUTPUT_BYTES = 32 * 1024 * 1024;
const MAX_VERSION_OUTPUT_BYTES = 64 * 1024;
const COOKIE_DIRECTORY_PREFIX = "fetchlane-cookies-";

export interface YtdlpCookie {
  name: string;
  value: string;
  domain?: string;
  hostOnly?: boolean;
  path?: string;
  secure?: boolean;
  expirationDate?: number;
}

export type YtdlpCookieProvider = (
  url: string,
) => Promise<readonly YtdlpCookie[]>;

export class YtdlpBin {
  private cookieDirectory: string | null = null;
  private resolved: Promise<YtdlpInfo> | null = null;

  constructor(
    private readonly spawn?: ProcessSpawner,
    private readonly cookieProvider?: YtdlpCookieProvider,
    private readonly safeProxyUrlFor?: (upstreamProxy: string) => string,
  ) {}

  ensure(): Promise<YtdlpInfo> {
    if (!this.resolved) {
      this.resolved = resolveBinary(this.spawn).catch((error: unknown) => {
        this.resolved = null;
        throw error;
      });
    }
    return this.resolved;
  }

  async probeUrl(url: string): Promise<ProbeResult> {
    const info = await this.ensure();
    const stdout = await runCapture(
      info.path,
      [
        "--ignore-config",
        "-J",
        "--flat-playlist",
        "--no-warnings",
        "--no-playlist-reverse",
        ...this.proxyArgs(),
        ...(await this.cookiesArgsForUrl(url)),
        url,
      ],
      {
        timeoutMs: PROBE_TIMEOUT_MS,
        maxBytes: MAX_PROBE_OUTPUT_BYTES,
        spawn: this.spawn,
      },
    );
    return parseProbe(JSON.parse(stdout) as Record<string, unknown>, url);
  }

  async cookiesArgsForUrl(url: string): Promise<string[]> {
    if (!this.cookieProvider) return [];
    const cookies = await this.cookieProvider(url);
    if (!cookies.length) return [];
    const cookieJar = this.cookieJarPath(url);
    fs.writeFileSync(
      cookieJar,
      serializeCookies(cookies, new URL(url).hostname),
      {
        encoding: "utf8",
        mode: 0o600,
      },
    );
    return ["--cookies", cookieJar];
  }

  proxyUrl(override: string): string {
    return this.safeProxyUrlFor?.(override.trim()) ?? override.trim();
  }

  private proxyArgs(): string[] {
    const proxy = this.proxyUrl("");
    return proxy ? ["--proxy", proxy] : [];
  }

  dispose(): void {
    if (!this.cookieDirectory) return;
    fs.rmSync(this.cookieDirectory, { recursive: true, force: true });
    this.cookieDirectory = null;
  }

  private cookieJarPath(url: string): string {
    if (!this.cookieDirectory) {
      this.cookieDirectory = fs.mkdtempSync(
        path.join(os.tmpdir(), COOKIE_DIRECTORY_PREFIX),
      );
      fs.chmodSync(this.cookieDirectory, 0o700);
    }
    const origin = new URL(url).origin;
    const name = createHash("sha256").update(origin).digest("hex");
    return path.join(this.cookieDirectory, `${name}.txt`);
  }
}

export function purgeStaleCookieDirectories(
  temporaryDirectory: string = os.tmpdir(),
): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(temporaryDirectory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (
      !entry.isDirectory() ||
      !entry.name.startsWith(COOKIE_DIRECTORY_PREFIX)
    ) {
      continue;
    }
    try {
      fs.rmSync(path.join(temporaryDirectory, entry.name), {
        recursive: true,
        force: true,
      });
    } catch {
      // A stale cookie directory that cannot be removed remains owner-only.
    }
  }
}

export function serializeCookies(
  cookies: readonly YtdlpCookie[],
  fallbackDomain: string,
): string {
  const lines = ["# Netscape HTTP Cookie File"];
  for (const cookie of cookies) {
    if (
      !cookie.name ||
      /[\t\r\n\0]/.test(cookie.name) ||
      /[\t\r\n\0]/.test(cookie.value) ||
      /[\t\r\n\0]/.test(cookie.domain ?? fallbackDomain) ||
      /[\t\r\n\0]/.test(cookie.path ?? "/")
    ) {
      continue;
    }
    lines.push(
      [
        cookie.domain ?? fallbackDomain,
        (cookie.hostOnly ?? !cookie.domain) ? "FALSE" : "TRUE",
        cookie.path || "/",
        cookie.secure ? "TRUE" : "FALSE",
        cookie.expirationDate ? Math.floor(cookie.expirationDate) : 0,
        cookie.name,
        cookie.value,
      ].join("\t"),
    );
  }
  return `${lines.join("\n")}\n`;
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseFormat(fmt: Record<string, unknown>): ProbeFormat | null {
  const rawFormatId = fmt.format_id;
  const formatId =
    optionalString(rawFormatId) ??
    optionalNumber(rawFormatId)?.toString() ??
    null;
  if (!formatId) return null;
  const width = optionalNumber(fmt.width);
  const height = optionalNumber(fmt.height);
  return {
    formatId,
    ext: optionalString(fmt.ext),
    resolution:
      optionalString(fmt.resolution) ??
      (width && height ? `${width}x${height}` : null),
    fps: optionalNumber(fmt.fps),
    vcodec: optionalString(fmt.vcodec),
    acodec: optionalString(fmt.acodec),
    filesize: optionalNumber(fmt.filesize),
    filesizeApprox: optionalNumber(fmt.filesize_approx),
    tbr: optionalNumber(fmt.tbr),
    abr: optionalNumber(fmt.abr),
    note: optionalString(fmt.format_note),
  };
}

export function parseProbe(
  value: Record<string, unknown>,
  originalUrl: string,
): ProbeResult {
  const isPlaylist = value._type === "playlist" || value.entries !== undefined;
  const formats = (Array.isArray(value.formats) ? value.formats : [])
    .filter(
      (format): format is Record<string, unknown> =>
        Boolean(format) && typeof format === "object",
    )
    .map(parseFormat)
    .filter((format): format is ProbeFormat => format !== null);

  if (!isPlaylist && formats.length === 0 && typeof value.url === "string") {
    const single = parseFormat({ format_id: "0", ...value });
    if (single) formats.push(single);
  }

  const entries: ProbeEntry[] = [];
  for (const raw of Array.isArray(value.entries) ? value.entries : []) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const url = optionalString(entry.url) ?? optionalString(entry.webpage_url);
    if (!url) continue;
    entries.push({
      url,
      title: optionalString(entry.title),
      duration: optionalNumber(entry.duration),
      thumbnail: optionalString(entry.thumbnail),
      uploader: optionalString(entry.uploader),
    });
  }

  return {
    kind: isPlaylist ? "playlist" : "video",
    title: optionalString(value.title),
    uploader: optionalString(value.uploader),
    duration: optionalNumber(value.duration),
    thumbnail: optionalString(value.thumbnail),
    formats,
    entries,
    originalUrl,
  };
}

async function resolveBinary(spawn?: ProcessSpawner): Promise<YtdlpInfo> {
  const binPath = findExecutableOnPath("yt-dlp");
  if (!binPath) {
    throw new Error(
      "yt-dlp was not found on PATH. Install yt-dlp, add it to PATH, then restart Fetchlane.",
    );
  }
  return {
    path: binPath,
    version: await versionOf(binPath, spawn),
    source: "system",
  };
}

async function runCapture(
  bin: string,
  args: string[],
  limits: { timeoutMs: number; maxBytes: number; spawn?: ProcessSpawner },
): Promise<string> {
  const result = await spawnAndCapture(bin, args, limits);
  if (result.error) throw result.error;
  if (result.timedOut) {
    throw new Error("yt-dlp did not respond before the request timed out.");
  }
  if (result.truncated) {
    throw new Error("yt-dlp returned more data than Fetchlane can process.");
  }
  if (result.exitCode !== 0) {
    throw new Error(`yt-dlp failed: ${result.stderr.slice(0, 500)}`);
  }
  return result.stdout;
}

async function versionOf(
  path: string,
  spawn?: ProcessSpawner,
): Promise<string> {
  const stdout = await runCapture(path, ["--version"], {
    timeoutMs: VERSION_TIMEOUT_MS,
    maxBytes: MAX_VERSION_OUTPUT_BYTES,
    spawn,
  });
  return stdout.trim();
}
