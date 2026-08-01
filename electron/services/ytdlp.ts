import { findExecutableOnPath, spawnAndCapture } from "../core/process-utils";

export interface YtdlpInfo {
  path: string;
  version: string;
  source: "system";
  latestKnown: null;
}

export interface YtdlpStatus {
  info: YtdlpInfo | null;
  phase: "idle" | "checking" | "updating" | "ready" | "error";
  latestKnown: null;
  updateAvailable: false;
  updateSupported: false;
  message: string | null;
  error: string | null;
  checkedAt: number | null;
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

/** Runs only the yt-dlp executable supplied by the user's system PATH. */
export class YtdlpBin {
  private cookiesFromBrowser: string | null = null;

  setCookiesFromBrowser(browser: string | null): void {
    this.cookiesFromBrowser = browser;
  }

  cookiesArgs(): string[] {
    return this.cookiesFromBrowser
      ? ["--cookies-from-browser", this.cookiesFromBrowser]
      : [];
  }

  async ensure(): Promise<YtdlpInfo> {
    const binPath = findExecutableOnPath("yt-dlp");
    if (!binPath) {
      throw new Error(
        "yt-dlp was not found on PATH. Install yt-dlp, add it to PATH, then restart Fetchlane.",
      );
    }
    return {
      path: binPath,
      version: await versionOf(binPath),
      source: "system",
      latestKnown: null,
    };
  }

  async getStatus(): Promise<YtdlpStatus> {
    const info = await this.ensure();
    return {
      info,
      phase: "ready",
      latestKnown: null,
      updateAvailable: false,
      updateSupported: false,
      message: "Using yt-dlp from your system PATH.",
      error: null,
      checkedAt: Date.now(),
    };
  }

  async probeUrl(url: string): Promise<ProbeResult> {
    const info = await this.ensure();
    const stdout = await runCapture(info.path, [
      "-J",
      "--flat-playlist",
      "--no-warnings",
      "--no-playlist-reverse",
      ...this.cookiesArgs(),
      url,
    ]);
    return parseProbe(JSON.parse(stdout) as Record<string, unknown>, url);
  }
}

function parseFormat(fmt: Record<string, unknown>): ProbeFormat | null {
  const formatId = fmt.format_id as string | undefined;
  if (!formatId) return null;
  const width = fmt.width as number | undefined;
  const height = fmt.height as number | undefined;
  return {
    formatId,
    ext: (fmt.ext as string | undefined) ?? null,
    resolution:
      (fmt.resolution as string | undefined) ??
      (width && height ? `${width}x${height}` : null),
    fps: (fmt.fps as number | undefined) ?? null,
    vcodec: (fmt.vcodec as string | undefined) ?? null,
    acodec: (fmt.acodec as string | undefined) ?? null,
    filesize: (fmt.filesize as number | undefined) ?? null,
    filesizeApprox: (fmt.filesize_approx as number | undefined) ?? null,
    tbr: (fmt.tbr as number | undefined) ?? null,
    abr: (fmt.abr as number | undefined) ?? null,
    note: (fmt.format_note as string | undefined) ?? null,
  };
}

export function parseProbe(
  value: Record<string, unknown>,
  originalUrl: string,
): ProbeResult {
  const isPlaylist = value._type === "playlist" || value.entries !== undefined;
  const formats = ((value.formats as unknown[]) ?? [])
    .map((format) => parseFormat(format as Record<string, unknown>))
    .filter((format): format is ProbeFormat => format !== null);

  if (!isPlaylist && formats.length === 0 && typeof value.url === "string") {
    const single = parseFormat({ format_id: "0", ...value });
    if (single) formats.push(single);
  }

  const entries: ProbeEntry[] = [];
  for (const raw of (value.entries as unknown[]) ?? []) {
    const entry = raw as Record<string, unknown>;
    const url = (entry.url ?? entry.webpage_url) as string | undefined;
    if (!url) continue;
    entries.push({
      url,
      title: (entry.title as string | undefined) ?? null,
      duration: (entry.duration as number | undefined) ?? null,
      thumbnail: (entry.thumbnail as string | undefined) ?? null,
      uploader: (entry.uploader as string | undefined) ?? null,
    });
  }

  return {
    kind: isPlaylist ? "playlist" : "video",
    title: (value.title as string | undefined) ?? null,
    uploader: (value.uploader as string | undefined) ?? null,
    duration: (value.duration as number | undefined) ?? null,
    thumbnail: (value.thumbnail as string | undefined) ?? null,
    formats,
    entries,
    originalUrl,
  };
}

async function runCapture(bin: string, args: string[]): Promise<string> {
  const result = await spawnAndCapture(bin, args);
  if (result.error) throw result.error;
  if (result.exitCode !== 0) {
    throw new Error(`yt-dlp failed: ${result.stderr.slice(0, 500)}`);
  }
  return result.stdout;
}

async function versionOf(path: string): Promise<string> {
  return (await runCapture(path, ["--version"])).trim();
}
