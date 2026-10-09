import { findDeno, jsRuntimeArgs } from "../core/js-runtime";
import {
  findExecutableOnPath,
  spawnAndCapture,
  type ProcessSpawner,
} from "../core/process-utils";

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
  protocol: string | null;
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
  // Set when the media was found by scanning a page yt-dlp does not support;
  // the host expects it as Referer on every request.
  referer?: string | null;
}

export interface ProbeOptions {
  referer?: string | null;
}

const PROBE_TIMEOUT_MS = 60_000;
const VERSION_TIMEOUT_MS = 10_000;
const MAX_PROBE_OUTPUT_BYTES = 32 * 1024 * 1024;
const MAX_VERSION_OUTPUT_BYTES = 64 * 1024;
export const IMPERSONATION_ARGS = ["--impersonate", "chrome"] as const;

export class YtdlpBin {
  private resolved: Promise<YtdlpInfo> | null = null;

  constructor(
    private readonly spawn?: ProcessSpawner,
    private readonly safeProxyUrlFor?: (
      upstreamProxy: string,
      tag?: string,
    ) => string,
    private readonly findJsRuntime: () => string | null = findDeno,
    private readonly executablePaths: () => {
      ytDlp?: string;
      ffmpeg?: string;
    } = () => ({}),
    // Settles once the login shell's PATH is applied, so lookups never miss
    // tools installed through it.
    private readonly pathReady: Promise<unknown> = Promise.resolve(),
  ) {}

  reset(): void {
    this.resolved = null;
  }

  ensure(): Promise<YtdlpInfo> {
    if (!this.resolved) {
      this.resolved = this.pathReady
        .then(() => resolveBinary(this.spawn, this.executablePaths().ytDlp))
        .catch((error: unknown) => {
          this.resolved = null;
          throw error;
        });
    }
    return this.resolved;
  }

  async probeUrl(
    url: string,
    { referer = null }: ProbeOptions = {},
  ): Promise<ProbeResult> {
    const info = await this.ensure();
    const stdout = await runCapture(
      info.path,
      [
        "--ignore-config",
        "-J",
        "--flat-playlist",
        "--no-warnings",
        "--no-playlist-reverse",
        ...IMPERSONATION_ARGS,
        ...this.runtimeArgs(),
        ...this.proxyArgs(),
        ...refererArgs(referer),
        url,
      ],
      {
        timeoutMs: PROBE_TIMEOUT_MS,
        maxBytes: MAX_PROBE_OUTPUT_BYTES,
        spawn: this.spawn,
      },
    );
    const probe = parseProbe(
      JSON.parse(stdout) as Record<string, unknown>,
      url,
    );
    return referer ? { ...probe, referer } : probe;
  }

  // Resolved on every call so installing Deno takes effect without a restart.
  runtimeArgs(): string[] {
    return [
      ...jsRuntimeArgs(this.findJsRuntime()),
      ...(this.executablePaths().ffmpeg
        ? ["--ffmpeg-location", this.executablePaths().ffmpeg!]
        : []),
    ];
  }

  proxyUrl(override: string, tag?: string): string {
    return this.safeProxyUrlFor?.(override.trim(), tag) ?? override.trim();
  }

  private proxyArgs(): string[] {
    const proxy = this.proxyUrl("");
    return proxy ? ["--proxy", proxy] : [];
  }
}

export function refererArgs(referer: string | null | undefined): string[] {
  return referer ? ["--add-headers", `Referer:${referer}`] : [];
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
    protocol: optionalString(fmt.protocol),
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

async function resolveBinary(
  spawn?: ProcessSpawner,
  override?: string,
): Promise<YtdlpInfo> {
  const binPath = override ?? findExecutableOnPath("yt-dlp");
  if (!binPath) {
    throw new Error(
      "yt-dlp was not found on PATH. Install yt-dlp, add it to PATH, then restart Fetchlane.",
    );
  }
  const [version, targets] = await Promise.all([
    versionOf(binPath, spawn),
    impersonationTargets(binPath, spawn),
  ]);
  if (!hasChromeImpersonation(targets)) {
    throw new Error(
      'yt-dlp does not have curl_cffi Chrome impersonation available. Install it with `python -m pip install "yt-dlp[default,curl-cffi]"`, then restart Fetchlane.',
    );
  }
  return {
    path: binPath,
    version,
    source: "system",
  };
}

function impersonationTargets(
  path: string,
  spawn?: ProcessSpawner,
): Promise<string> {
  return runCapture(path, ["--list-impersonate-targets"], {
    timeoutMs: VERSION_TIMEOUT_MS,
    maxBytes: MAX_VERSION_OUTPUT_BYTES,
    spawn,
  });
}

export function hasChromeImpersonation(output: string): boolean {
  return output.split("\n").some((line) => {
    const normalized = line.toLowerCase();
    return (
      normalized.includes("chrome") &&
      normalized.includes("curl_cffi") &&
      !normalized.includes("unavailable") &&
      !normalized.includes("not available")
    );
  });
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
