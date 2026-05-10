import { spawn } from "child_process";
import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";

export interface YtdlpInfo {
  path: string;
  version: string;
  source: "system" | "managed" | "custom";
  latestKnown: string | null;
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
      const sys = which("yt-dlp");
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

function parseProbe(
  v: Record<string, unknown>,
  originalUrl: string
): ProbeResult {
  const kind = (v["_type"] as string) ?? "video";
  const isPlaylist = kind === "playlist" || v["entries"] !== undefined;

  const rawFormats = (v["formats"] as unknown[]) ?? [];
  const formats: ProbeFormat[] = [];
  for (const f of rawFormats) {
    const fmt = f as Record<string, unknown>;
    const formatId = fmt["format_id"] as string | undefined;
    if (!formatId) continue;
    formats.push({
      formatId,
      ext: (fmt["ext"] as string | undefined) ?? null,
      resolution: (fmt["resolution"] as string | undefined) ?? null,
      fps: (fmt["fps"] as number | undefined) ?? null,
      vcodec: (fmt["vcodec"] as string | undefined) ?? null,
      acodec: (fmt["acodec"] as string | undefined) ?? null,
      filesize: (fmt["filesize"] as number | undefined) ?? null,
      filesizeApprox: (fmt["filesize_approx"] as number | undefined) ?? null,
      tbr: (fmt["tbr"] as number | undefined) ?? null,
      abr: (fmt["abr"] as number | undefined) ?? null,
      note: (fmt["format_note"] as string | undefined) ?? null,
    });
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

function which(bin: string): string | null {
  const pathDirs = (process.env.PATH ?? "").split(path.delimiter);
  const ext = process.platform === "win32" ? ".exe" : "";
  for (const dir of pathDirs) {
    const candidate = path.join(dir, bin + ext);
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch (_) {}
  }
  return null;
}

function runCapture(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const proc = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    proc.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    proc.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    proc.on("close", (code) => {
      if (code !== 0) reject(new Error(`yt-dlp failed: ${stderr.slice(0, 500)}`));
      else resolve(stdout);
    });
    proc.on("error", reject);
  });
}

async function versionOf(p: string): Promise<string> {
  const out = await runCapture(p, ["--version"]);
  return out.trim();
}

async function fetchLatestVersion(): Promise<string> {
  const resp = await fetch(
    "https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest",
    { headers: { "User-Agent": "ytp-dlp-wrapper" } }
  );
  if (!resp.ok) throw new Error(`GitHub API ${resp.status}`);
  const data = (await resp.json()) as { tag_name: string };
  return data.tag_name;
}

async function downloadBinary(dest: string, tag: string): Promise<void> {
  let asset: string;
  if (process.platform === "win32") asset = "yt-dlp.exe";
  else if (process.platform === "darwin") asset = "yt-dlp_macos";
  else asset = "yt-dlp";

  const base = `https://github.com/yt-dlp/yt-dlp/releases/download/${tag}`;
  const expectedHash = await fetchExpectedSha256(base, asset);

  const resp = await fetch(`${base}/${asset}`, {
    headers: { "User-Agent": "ytp-dlp-wrapper" },
  });
  if (!resp.ok) throw new Error(`Download failed: ${resp.status}`);
  const buffer = Buffer.from(await resp.arrayBuffer());

  const actualHash = createHash("sha256").update(buffer).digest("hex");
  if (actualHash.toLowerCase() !== expectedHash.toLowerCase()) {
    throw new Error(
      `yt-dlp checksum mismatch for ${asset}: expected ${expectedHash}, got ${actualHash}`,
    );
  }

  const tmp = dest + ".download";
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(tmp, buffer);

  if (process.platform !== "win32") {
    fs.chmodSync(tmp, 0o755);
  }
  fs.renameSync(tmp, dest);
}

async function fetchExpectedSha256(base: string, asset: string): Promise<string> {
  const resp = await fetch(`${base}/SHA2-256SUMS`, {
    headers: { "User-Agent": "ytp-dlp-wrapper" },
  });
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
