import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { findExecutableOnPath, spawnAndCapture } from "./process-utils";

export interface YtdlpInfo {
  path: string;
  version: string;
  source: "system" | "managed" | "custom";
  latestKnown: string | null;
}

export interface YtdlpStatus {
  info: YtdlpInfo | null;
  phase: "idle" | "checking" | "updating" | "ready" | "error";
  latestKnown: string | null;
  updateAvailable: boolean;
  updateSupported: boolean;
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

export class YtdlpBin {
  private appDataDir: string;
  private customPath: string | null = null;
  private cookiesFromBrowser: string | null = null;
  private opChain: Promise<unknown> = Promise.resolve();

  constructor(appDataDir: string) {
    this.appDataDir = appDataDir;
  }

  setCustomPath(p: string | null): void {
    this.customPath = p;
  }

  setCookiesFromBrowser(browser: string | null): void {
    this.cookiesFromBrowser = browser;
  }

  cookiesArgs(): string[] {
    return this.cookiesFromBrowser
      ? ["--cookies-from-browser", this.cookiesFromBrowser]
      : [];
  }

  private managedPath(): string {
    const bin = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
    return path.join(this.appDataDir, "bin", bin);
  }

  async ensure(autoUpdate: boolean): Promise<YtdlpInfo> {
    return this.runExclusive(() => this.ensureInternal(autoUpdate));
  }

  async getStatus(): Promise<YtdlpStatus> {
    return this.runExclusive(async () => {
      const info = await this.ensureInternal(false);
      return statusFromInfo(info, {
        latestKnown: info.latestKnown,
        updateAvailable:
          !!info.latestKnown && info.latestKnown !== info.version,
        updateSupported: info.source !== "custom",
        message: statusMessageForInfo(info),
        error: null,
      });
    });
  }

  async checkForUpdates(): Promise<YtdlpStatus> {
    return this.runExclusive(async () => {
      const info = await this.ensureInternal(false);
      if (info.source === "custom") {
        return statusFromInfo(info, {
          latestKnown: null,
          updateAvailable: false,
          updateSupported: false,
          message: "Using a custom yt-dlp binary. Automatic update checks are unavailable.",
          error: null,
        });
      }

      const latest = await fetchLatestVersion();
      const nextInfo: YtdlpInfo = { ...info, latestKnown: latest };
      return statusFromInfo(nextInfo, {
        latestKnown: latest,
        updateAvailable: latest !== info.version,
        updateSupported: true,
        message:
          latest === info.version
            ? "yt-dlp is up to date."
            : `yt-dlp ${latest} is available.`,
        error: null,
      });
    });
  }

  async applyUpdate(): Promise<YtdlpStatus> {
    return this.runExclusive(async () => {
      const info = await this.ensureInternal(false);
      if (info.source === "custom") {
        throw new Error(
          "Custom yt-dlp binaries must be updated outside Fetchlane.",
        );
      }

      const latest = await fetchLatestVersion();
      if (latest === info.version) {
        const currentInfo = { ...info, latestKnown: latest };
        return statusFromInfo(currentInfo, {
          latestKnown: latest,
          updateAvailable: false,
          updateSupported: true,
          message: "yt-dlp is already up to date.",
          error: null,
        });
      }

      const managed = this.managedPath();
      fs.mkdirSync(path.dirname(managed), { recursive: true });
      await downloadBinary(managed, latest);
      const version = await versionOf(managed).catch(() => latest);
      const updatedInfo: YtdlpInfo = {
        path: managed,
        version,
        source: "managed",
        latestKnown: latest,
      };
      return statusFromInfo(updatedInfo, {
        latestKnown: latest,
        updateAvailable: version !== latest,
        updateSupported: true,
        message:
          version === latest
            ? `Updated yt-dlp to ${version}.`
            : `Downloaded ${latest}, but yt-dlp reported version ${version}.`,
        error: null,
      });
    });
  }

  private async ensureInternal(autoUpdate: boolean): Promise<YtdlpInfo> {
    if (this.customPath) {
      const version = await versionOf(this.customPath);
      const info: YtdlpInfo = {
        path: this.customPath,
        version,
        source: "custom",
        latestKnown: null,
      };
      return info;
    }

    const managed = this.managedPath();
    let binPath: string;
    let source: "managed" | "system";

    if (fs.existsSync(managed)) {
      binPath = managed;
      source = "managed";
    } else {
      const sys = findExecutableOnPath("yt-dlp");
      if (sys) {
        binPath = sys;
        source = "system";
      } else {
        fs.mkdirSync(path.dirname(managed), { recursive: true });
        const latest = await fetchLatestVersion();
        await downloadBinary(managed, latest);
        const version = await versionOf(managed);
        const info: YtdlpInfo = {
          path: managed,
          version,
          source: "managed",
          latestKnown: latest,
        };
        return info;
      }
    }

    let version = await versionOf(binPath);
    let latestKnown: string | null = null;

    if (autoUpdate) {
      try {
        const latest = await fetchLatestVersion();
        latestKnown = latest;
        if (version !== latest) {
          fs.mkdirSync(path.dirname(managed), { recursive: true });
          await downloadBinary(managed, latest);
          binPath = managed;
          source = "managed";
          version = await versionOf(binPath).catch(() => latest);
        }
      } catch (_) {}
    }

    const info: YtdlpInfo = { path: binPath, version, source, latestKnown };
    return info;
  }

  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const next = this.opChain.catch(() => undefined).then(task);
    this.opChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async probeUrl(url: string): Promise<ProbeResult> {
    const info = await this.ensure(false);
    const stdout = await runCapture(info.path, [
      "-J",
      "--flat-playlist",
      "--no-warnings",
      "--no-playlist-reverse",
      ...this.cookiesArgs(),
      url,
    ]);
    const v = JSON.parse(stdout) as Record<string, unknown>;
    return parseProbe(v, url);
  }
}

/** Read one entry of the yt-dlp "formats" array, or a single-format info dict. */
function parseFormat(fmt: Record<string, unknown>): ProbeFormat | null {
  const formatId = fmt["format_id"] as string | undefined;
  if (!formatId) return null;
  const width = fmt["width"] as number | undefined;
  const height = fmt["height"] as number | undefined;
  return {
    formatId,
    ext: (fmt["ext"] as string | undefined) ?? null,
    resolution:
      (fmt["resolution"] as string | undefined) ??
      (width && height ? `${width}x${height}` : null),
    fps: (fmt["fps"] as number | undefined) ?? null,
    vcodec: (fmt["vcodec"] as string | undefined) ?? null,
    acodec: (fmt["acodec"] as string | undefined) ?? null,
    filesize: (fmt["filesize"] as number | undefined) ?? null,
    filesizeApprox: (fmt["filesize_approx"] as number | undefined) ?? null,
    tbr: (fmt["tbr"] as number | undefined) ?? null,
    abr: (fmt["abr"] as number | undefined) ?? null,
    note: (fmt["format_note"] as string | undefined) ?? null,
  };
}

export function parseProbe(
  v: Record<string, unknown>,
  originalUrl: string
): ProbeResult {
  const kind = (v["_type"] as string) ?? "video";
  const isPlaylist = kind === "playlist" || v["entries"] !== undefined;

  const rawFormats = (v["formats"] as unknown[]) ?? [];
  const formats: ProbeFormat[] = [];
  for (const f of rawFormats) {
    const parsed = parseFormat(f as Record<string, unknown>);
    if (parsed) formats.push(parsed);
  }

  // Extractors that expose a single stream (many non-YouTube sites, direct
  // media links, embeds) omit "formats" entirely and put the format fields on
  // the info dict itself. Without this the format list comes back empty and
  // the UI has nothing to offer.
  if (!isPlaylist && !formats.length && typeof v["url"] === "string") {
    const single = parseFormat({ format_id: "0", ...v });
    if (single) formats.push(single);
  }

  const rawEntries = (v["entries"] as unknown[]) ?? [];
  const entries: ProbeEntry[] = [];
  for (const e of rawEntries) {
    const entry = e as Record<string, unknown>;
    const entryUrl = (
      (entry["url"] ?? entry["webpage_url"]) as string | undefined
    ) ?? null;
    if (!entryUrl) continue;
    entries.push({
      url: entryUrl,
      title: (entry["title"] as string | undefined) ?? null,
      duration: (entry["duration"] as number | undefined) ?? null,
      thumbnail: (entry["thumbnail"] as string | undefined) ?? null,
      uploader: (entry["uploader"] as string | undefined) ?? null,
    });
  }

  return {
    kind: isPlaylist ? "playlist" : "video",
    title: (v["title"] as string) ?? null,
    uploader: (v["uploader"] as string) ?? null,
    duration: (v["duration"] as number) ?? null,
    thumbnail: (v["thumbnail"] as string) ?? null,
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

async function versionOf(p: string): Promise<string> {
  const out = await runCapture(p, ["--version"]);
  return out.trim();
}

async function fetchLatestVersion(): Promise<string> {
  const resp = await fetchWithFriendlyErrors(
    "https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest",
    "checking for yt-dlp updates",
    { headers: { "User-Agent": "Fetchlane" } },
  );
  if (!resp.ok) throw new Error(`GitHub API ${resp.status}`);
  const data = (await resp.json()) as { tag_name: string };
  return data.tag_name;
}

/**
 * Pick the release asset for this machine.
 *
 * The standalone builds bundle curl_cffi, which yt-dlp needs to impersonate a
 * browser on sites that fingerprint TLS. The small dependency-free "yt-dlp"
 * zip loses that ability (and needs a system Python), so it is only a
 * last resort for architectures with no standalone build.
 */
export function releaseAssetName(
  platform: NodeJS.Platform,
  arch: string,
  musl: boolean,
): string {
  if (platform === "win32") {
    if (arch === "arm64") return "yt-dlp_arm64.exe";
    if (arch === "ia32") return "yt-dlp_x86.exe";
    return "yt-dlp.exe";
  }
  if (platform === "darwin") return "yt-dlp_macos";
  if (platform === "linux") {
    if (arch === "x64") return musl ? "yt-dlp_musllinux" : "yt-dlp_linux";
    if (arch === "arm64") {
      return musl ? "yt-dlp_musllinux_aarch64" : "yt-dlp_linux_aarch64";
    }
  }
  return "yt-dlp";
}

let muslCache: boolean | null = null;

/** musl builds report no glibc runtime version in the diagnostic report. */
function isMuslLibc(): boolean {
  if (muslCache !== null) return muslCache;
  try {
    const report = process.report?.getReport?.() as
      | { header?: { glibcVersionRuntime?: string } }
      | undefined;
    muslCache = !report?.header?.glibcVersionRuntime;
  } catch {
    muslCache = false;
  }
  return muslCache;
}

async function downloadBinary(dest: string, tag: string): Promise<void> {
  const asset = releaseAssetName(process.platform, process.arch, isMuslLibc());

  const base = `https://github.com/yt-dlp/yt-dlp/releases/download/${tag}`;
  const expectedHash = await fetchExpectedSha256(base, asset);

  const resp = await fetchWithFriendlyErrors(
    `${base}/${asset}`,
    "downloading the yt-dlp update",
    { headers: { "User-Agent": "Fetchlane" } },
  );
  if (!resp.ok) throw new Error(`Download failed: ${resp.status}`);
  const buffer = Buffer.from(await resp.arrayBuffer());

  const actualHash = createHash("sha256").update(buffer).digest("hex");
  if (actualHash.toLowerCase() !== expectedHash.toLowerCase()) {
    throw new Error(
      `yt-dlp checksum mismatch for ${asset}: expected ${expectedHash}, got ${actualHash}`,
    );
  }

  const tmp = `${dest}.${process.pid}.${Date.now()}.download`;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(tmp, buffer);

  if (process.platform !== "win32") {
    fs.chmodSync(tmp, 0o755);
  }
  fs.renameSync(tmp, dest);
}

async function fetchExpectedSha256(base: string, asset: string): Promise<string> {
  const resp = await fetchWithFriendlyErrors(
    `${base}/SHA2-256SUMS`,
    "verifying the yt-dlp update",
    { headers: { "User-Agent": "Fetchlane" } },
  );
  if (!resp.ok) {
    throw new Error(`Failed to fetch SHA2-256SUMS: ${resp.status}`);
  }
  const text = await resp.text();
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    // Format: "<hex>  <filename>" (two spaces) or "<hex> *<filename>"
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(trimmed);
    if (m && m[2] === asset) return m[1];
  }
  throw new Error(`No SHA256 entry for ${asset} in SHA2-256SUMS`);
}

async function fetchWithFriendlyErrors(
  url: string,
  action: string,
  init: RequestInit,
): Promise<Response> {
  let resp: Response;
  try {
    resp = await fetch(url, init);
  } catch (error) {
    const msg =
      error instanceof Error ? error.message : "Unknown network error";
    throw new Error(`Network error while ${action}: ${msg}`);
  }
  if (resp.ok) return resp;
  throw new Error(httpErrorMessage(resp.status, action));
}

function httpErrorMessage(status: number, action: string): string {
  if (status === 404) return `Could not finish ${action}: release asset was not found.`;
  if (status === 403 || status === 429) {
    return `Could not finish ${action}: GitHub rate limited the request. Please try again in a moment.`;
  }
  if (status >= 500) {
    return `Could not finish ${action}: GitHub is having a temporary server problem (${status}).`;
  }
  return `Could not finish ${action}: GitHub responded with ${status}.`;
}

function statusFromInfo(
  info: YtdlpInfo,
  details: {
    latestKnown: string | null;
    updateAvailable: boolean;
    updateSupported: boolean;
    message: string | null;
    error: string | null;
  },
): YtdlpStatus {
  return {
    info: { ...info, latestKnown: details.latestKnown },
    phase: details.error ? "error" : "ready",
    latestKnown: details.latestKnown,
    updateAvailable: details.updateAvailable,
    updateSupported: details.updateSupported,
    message: details.message,
    error: details.error,
    checkedAt: Date.now(),
  };
}

function statusMessageForInfo(info: YtdlpInfo): string {
  if (info.source === "custom") {
    return "Using a custom yt-dlp binary.";
  }
  if (info.source === "managed") {
    return "Using the Fetchlane-managed yt-dlp binary.";
  }
  return "Using yt-dlp from your system PATH.";
}
