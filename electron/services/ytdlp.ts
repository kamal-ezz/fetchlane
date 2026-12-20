import { jsRuntimeArgs, ytdlpEnv } from "../core/js-runtime";
import { spawnInOwnGroup, terminateProcessTree } from "./process-tree";
import { spawnAndCapture, type ProcessSpawner } from "../core/process-utils";
import type { ToolPaths } from "./tools";

export interface YtdlpInfo {
  path: string;
  version: string;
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
  sizeBytes?: number | null;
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
  signal?: AbortSignal;
  referer?: string | null;
}

const PROBE_TIMEOUT_MS = 60_000;
const VERSION_TIMEOUT_MS = 10_000;
const MAX_PROBE_OUTPUT_BYTES = 32 * 1024 * 1024;
const MAX_VERSION_OUTPUT_BYTES = 64 * 1024;
export const IMPERSONATION_ARGS = ["--impersonate", "chrome"] as const;

export class YtdlpBin {
  private resolved: Promise<YtdlpInfo> | null = null;
  private activeProbes = 0;

  get isProbing(): boolean {
    return this.activeProbes > 0;
  }

  constructor(
    private readonly tools: Pick<ToolPaths, "dir" | "ytDlp">,
    private readonly spawn?: ProcessSpawner,
    private readonly safeProxyUrlFor?: (
      upstreamProxy: string,
      tag?: string,
    ) => string,
    // The proxy from Settings, read per probe so changes apply right away.
    private readonly configuredProxy: () => string = () => "",
    // The browser whose sign-in cookies yt-dlp uses, if any; read per run.
    private readonly cookiesBrowser: () => string = () => "",
  ) {}

  reset(): void {
    this.resolved = null;
  }

  ensure(): Promise<YtdlpInfo> {
    if (!this.resolved) {
      this.resolved = resolveBinary(this.tools.ytDlp, this.spawn).catch(
        (error: unknown) => {
          this.resolved = null;
          throw error;
        },
      );
    }
    return this.resolved;
  }

  async probeUrl(
    url: string,
    options: ProbeOptions = {},
  ): Promise<ProbeResult> {
    this.activeProbes++;
    try {
      return await this.runProbe(url, options);
    } finally {
      this.activeProbes--;
    }
  }

  private async runProbe(
    url: string,
    { referer = null, signal }: ProbeOptions = {},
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
        signal,
        timeoutMs: PROBE_TIMEOUT_MS,
        maxBytes: MAX_PROBE_OUTPUT_BYTES,
        spawn: this.spawn ?? spawnInOwnGroup,
        terminate: this.spawn ? undefined : terminateProcessTree,
      },
    );
    const probe = parseProbe(
      JSON.parse(stdout) as Record<string, unknown>,
      url,
    );
    return referer ? { ...probe, referer } : probe;
  }

  // Arguments every yt-dlp run gets, for probes and downloads alike.
  runtimeArgs(): string[] {
    const browser = this.cookiesBrowser();
    return [
      ...jsRuntimeArgs(),
      "--ffmpeg-location",
      this.tools.dir,
      ...(browser ? ["--cookies-from-browser", browser] : []),
    ];
  }

  proxyUrl(override: string, tag?: string): string {
    return this.safeProxyUrlFor?.(override.trim(), tag) ?? override.trim();
  }

  private proxyArgs(): string[] {
    const proxy = this.proxyUrl(this.configuredProxy());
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
      sizeBytes:
        optionalNumber(entry.filesize) ?? optionalNumber(entry.filesize_approx),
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
  binPath: string,
  spawn?: ProcessSpawner,
): Promise<YtdlpInfo> {
  const [version, targets] = await Promise.all([
    versionOf(binPath, spawn),
    impersonationTargets(binPath, spawn),
  ]);
  if (!hasChromeImpersonation(targets)) {
    throw new Error(
      "yt-dlp does not have curl_cffi Chrome impersonation available. Repair it from Settings.",
    );
  }
  return {
    path: binPath,
    version,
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

function hasChromeImpersonation(output: string): boolean {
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
  limits: {
    timeoutMs: number;
    maxBytes: number;
    spawn?: ProcessSpawner;
    signal?: AbortSignal;
    terminate?: typeof terminateProcessTree;
  },
): Promise<string> {
  const result = await spawnAndCapture(bin, args, {
    ...limits,
    env: ytdlpEnv(),
  });
  limits.signal?.throwIfAborted();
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
