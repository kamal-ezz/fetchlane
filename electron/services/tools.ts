import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { spawnAndCapture } from "../core/process-utils";
import { unzip } from "../core/unzip";

// Fetchlane downloads and updates the tools it runs, so nothing has to be
// installed by hand. Every download is checked against the SHA-256 sums its
// publisher lists next to it, and only moved into place once complete.

export type ToolId = "ytDlp" | "ffmpeg";

export interface ToolPaths {
  dir: string;
  ytDlp: string;
  ffmpeg: string;
  ffprobe: string;
}

export interface InstallProgress {
  receivedBytes: number;
  totalBytes: number | null;
}

interface InstallOptions {
  fetch?: typeof fetch;
  platform?: NodeJS.Platform;
  arch?: string;
  onProgress?: (progress: InstallProgress) => void;
  validate?: (paths: ToolPaths) => Promise<void>;
  // Whether a command can run; used to check for tar and xz.
  hasCommand?: (command: string) => Promise<boolean>;
}

// One download, the sums file that covers it, and where its files go.
interface Artifact {
  url: string;
  checksums: (downloadedUrl: string) => string;
  // Archive members and their destinations, or a folder made of the whole
  // archive with the executable inside it.
  install: Array<[member: string, target: string]> | FolderInstall;
}
interface FolderInstall {
  folder: string;
  executable: string;
}

const YTDLP = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/";
const FFMPEG_BUILDS =
  "https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/";
// yt-dlp's FFmpeg builds do not cover macOS; these are static and notarized.
const MACOS_FFMPEG = "https://ffmpeg.martin-riedl.de/redirect/latest/macos/";

// The unpacked ("onedir") builds start about twice as fast as the single-file
// ones, which unpack themselves to a temporary folder on every run.
const YTDLP_BUILDS: Record<string, [archive: string, executable: string]> = {
  "linux-x64": ["yt-dlp_linux.zip", "yt-dlp_linux"],
  "linux-arm64": ["yt-dlp_linux_aarch64.zip", "yt-dlp_linux_aarch64"],
  "darwin-x64": ["yt-dlp_macos.zip", "yt-dlp_macos"],
  "darwin-arm64": ["yt-dlp_macos.zip", "yt-dlp_macos"],
  "win32-x64": ["yt-dlp_win.zip", "yt-dlp.exe"],
  "win32-arm64": ["yt-dlp_win_arm64.zip", "yt-dlp_arm64.exe"],
  "win32-ia32": ["yt-dlp_win_x86.zip", "yt-dlp_x86.exe"],
};

const FFMPEG_BUILD_TARGETS: Record<string, string> = {
  "linux-x64": "linux64",
  "linux-arm64": "linuxarm64",
  "win32-x64": "win64",
  "win32-arm64": "winarm64",
  "win32-ia32": "win32",
};

const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024;
const STALL_TIMEOUT_MS = 60_000;

export function toolPaths(
  dir: string,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): ToolPaths {
  const exe = (name: string) => (platform === "win32" ? `${name}.exe` : name);
  const ytDlp = YTDLP_BUILDS[`${platform}-${arch}`]?.[1] ?? exe("yt-dlp");
  return {
    dir,
    ytDlp: path.join(dir, "yt-dlp", ytDlp),
    ffmpeg: path.join(dir, exe("ffmpeg")),
    ffprobe: path.join(dir, exe("ffprobe")),
  };
}

export function toolArtifacts(
  id: ToolId,
  paths: ToolPaths,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): Artifact[] {
  const key = `${platform}-${arch}`;
  if (id === "ytDlp") {
    const build = YTDLP_BUILDS[key];
    if (!build) throw unsupported("yt-dlp", key);
    return [
      {
        url: YTDLP + build[0],
        checksums: () => `${YTDLP}SHA2-256SUMS`,
        install: { folder: path.dirname(paths.ytDlp), executable: build[1] },
      },
    ];
  }
  if (platform === "darwin") {
    const macArch = arch === "arm64" ? "arm64" : "amd64";
    return (["ffprobe", "ffmpeg"] as const).map((name) => ({
      url: `${MACOS_FFMPEG}${macArch}/release/${name}.zip`,
      checksums: (downloadedUrl) => `${downloadedUrl}.sha256`,
      install: [[name, paths[name]]],
    }));
  }
  const target = FFMPEG_BUILD_TARGETS[key];
  if (!target) throw unsupported("FFmpeg", key);
  const name = `ffmpeg-master-latest-${target}-gpl`;
  const ext = platform === "win32" ? ".exe" : "";
  return [
    {
      url: `${FFMPEG_BUILDS}${name}${platform === "win32" ? ".zip" : ".tar.xz"}`,
      checksums: () => `${FFMPEG_BUILDS}checksums.sha256`,
      install: [
        [`${name}/bin/ffprobe${ext}`, paths.ffprobe],
        [`${name}/bin/ffmpeg${ext}`, paths.ffmpeg],
      ],
    },
  ];
}

export async function installTool(
  id: ToolId,
  paths: ToolPaths,
  {
    fetch: fetchFn = fetch,
    platform = process.platform,
    arch = process.arch,
    onProgress,
    validate,
    hasCommand = commandRuns,
  }: InstallOptions = {},
): Promise<void> {
  const work = installDirectory(id, paths);
  const transfer = { fetchFn, onProgress };
  const candidate = toolPaths(path.join(work, "candidate"), platform, arch);
  const artifacts = toolArtifacts(id, candidate, platform, arch);
  if (artifacts.some((artifact) => artifact.url.endsWith(".tar.xz")))
    await requireTarXz(hasCommand);
  await fs.mkdir(paths.dir, { recursive: true });
  await fs.mkdir(work);
  try {
    await fs.mkdir(candidate.dir);
    for (const [index, artifact] of artifacts.entries()) {
      const unpacked = path.join(work, `unpacked-${index}`);
      await fetchArtifact(artifact, { work, unpacked }, transfer);
      await placeArtifact(artifact.install, unpacked);
    }
    const previous = path.join(work, "previous");
    await fs.mkdir(previous);
    for (const target of toolTargets(id, paths)) {
      const name = path.basename(target);
      await renameIfPresent(target, path.join(previous, name));
      await fs.rename(path.join(candidate.dir, name), target);
    }
    await validate?.(paths);
    await fs.rename(previous, path.join(work, "committed"));
  } finally {
    await recoverToolInstall(id, paths);
  }
}

// The previous folder marks a replacement that has not committed. Restore
// each original before cleaning up, even after an interrupted app session.
export async function recoverToolInstall(
  id: ToolId,
  paths: ToolPaths,
): Promise<void> {
  const work = installDirectory(id, paths);
  const previous = path.join(work, "previous");
  if (await isPresent(previous)) await restorePrevious(id, paths, work);
  await fs.rm(work, { recursive: true, force: true });
}

async function restorePrevious(
  id: ToolId,
  paths: ToolPaths,
  work: string,
): Promise<void> {
  const previous = path.join(work, "previous");
  for (const target of toolTargets(id, paths)) {
    const name = path.basename(target);
    const candidate = path.join(work, "candidate", name);
    // Returning the replacement to staging makes rollback safe to repeat.
    if (!(await isPresent(candidate))) await fs.rename(target, candidate);
    await renameIfPresent(path.join(previous, name), target);
  }
  await fs.rename(previous, path.join(work, "restored"));
}

function installDirectory(id: ToolId, paths: ToolPaths): string {
  return path.join(paths.dir, `.install-${id}`);
}

function toolTargets(id: ToolId, paths: ToolPaths): string[] {
  return id === "ytDlp"
    ? [path.dirname(paths.ytDlp)]
    : [paths.ffprobe, paths.ffmpeg];
}

async function isPresent(file: string): Promise<boolean> {
  return fs.lstat(file).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      throw error;
    },
  );
}

async function renameIfPresent(source: string, target: string): Promise<void> {
  await fs.rename(source, target).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  });
}

interface ArtifactTransfer {
  fetchFn: typeof fetch;
  onProgress: InstallOptions["onProgress"];
}

// Downloads one artifact, checks it against its published sums and unpacks
// the members it needs into a new folder.
async function fetchArtifact(
  artifact: Artifact,
  { work, unpacked }: { work: string; unpacked: string },
  transfer: ArtifactTransfer,
): Promise<void> {
  const fileName = path.basename(new URL(artifact.url).pathname);
  const file = path.join(work, fileName);
  const { sha256, url } = await download(artifact.url, file, transfer);
  const sums = await fetchText(transfer.fetchFn, artifact.checksums(url));
  if (expectedSha256(sums, fileName) !== sha256)
    throw new Error(
      `The downloaded ${fileName} did not match its published checksum. Try again.`,
    );
  await fs.mkdir(unpacked);
  const { install } = artifact;
  const members = Array.isArray(install)
    ? install.map(([member]) => member)
    : undefined;
  if (fileName.endsWith(".tar.xz")) {
    await untar(file, unpacked, members!);
    return;
  }
  await unzip(file, unpacked, { only: members });
}

// Moves an unpacked artifact's files to their places in the candidate.
async function placeArtifact(
  install: Artifact["install"],
  unpacked: string,
): Promise<void> {
  if (!Array.isArray(install)) {
    await fs.chmod(path.join(unpacked, install.executable), 0o755);
    await fs.rename(unpacked, install.folder);
    return;
  }
  for (const [member, target] of install) {
    const source = path.join(unpacked, member);
    await fs.chmod(source, 0o755);
    await fs.rename(source, target);
  }
}

async function download(
  url: string,
  file: string,
  { fetchFn, onProgress }: ArtifactTransfer,
): Promise<{ sha256: string; url: string }> {
  const controller = new AbortController();
  const stalled = setTimeout(() => controller.abort(), STALL_TIMEOUT_MS);
  const output = await fs.open(file, "w");
  try {
    const response = await fetchFn(url, { signal: controller.signal });
    if (!response.ok || !response.body)
      throw new Error(`Download failed (HTTP ${response.status}).`);
    const totalBytes = Number(response.headers.get("content-length")) || null;
    const sha256 = await writeBody(response.body, output, {
      stalled,
      onReceived: (receivedBytes) =>
        onProgress?.({ receivedBytes, totalBytes }),
    });
    return { sha256, url: response.url || url };
  } catch (error) {
    if (controller.signal.aborted)
      throw new Error("The download stopped responding. Try again.");
    throw error;
  } finally {
    clearTimeout(stalled);
    await output.close();
  }
}

// Streams the body into the file and returns its SHA-256. Each chunk
// postpones the stall timeout.
async function writeBody(
  body: NonNullable<Response["body"]>,
  output: fs.FileHandle,
  {
    stalled,
    onReceived,
  }: {
    stalled: NodeJS.Timeout;
    onReceived: (receivedBytes: number) => void;
  },
): Promise<string> {
  const hash = createHash("sha256");
  const reader = body.getReader();
  let receivedBytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return hash.digest("hex");
    stalled.refresh();
    receivedBytes += value.byteLength;
    if (receivedBytes > MAX_DOWNLOAD_BYTES)
      throw new Error("The download is larger than expected.");
    hash.update(value);
    await output.write(value);
    onReceived(receivedBytes);
  }
}

async function fetchText(fetchFn: typeof fetch, url: string): Promise<string> {
  const response = await fetchFn(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok)
    throw new Error(`Checksum download failed (HTTP ${response.status}).`);
  return response.text();
}

export function expectedSha256(sums: string, fileName: string): string | null {
  for (const line of sums.split(/\r?\n/)) {
    const [hash, name] = line.trim().split(/\s+\*?/);
    if (name === fileName && /^[0-9a-f]{64}$/i.test(hash ?? ""))
      return hash!.toLowerCase();
  }
  return null;
}

async function commandRuns(command: string): Promise<boolean> {
  const result = await spawnAndCapture(command, ["--version"], {
    timeoutMs: 10_000,
    maxBytes: 4096,
  });
  return !result.error && !result.timedOut && result.exitCode === 0;
}

// FFmpeg's Linux builds are .tar.xz, which only tar with xz can unpack. Both
// ship with nearly every distribution, but minimal installs can lack xz.
async function requireTarXz(
  hasCommand: (command: string) => Promise<boolean>,
): Promise<void> {
  const missing: string[] = [];
  for (const command of ["tar", "xz"])
    if (!(await hasCommand(command))) missing.push(command);
  if (missing.length)
    throw new Error(
      `FFmpeg needs ${missing.join(" and ")} to unpack. Install ${missing.length > 1 ? "them" : "it"} with your package manager (for example "sudo dnf install ${missing.join(" ")}", or "sudo apt install ${missing.map((name) => (name === "xz" ? "xz-utils" : name)).join(" ")}"), then try again.`,
    );
}

async function untar(
  archive: string,
  directory: string,
  members: string[],
): Promise<void> {
  const result = await spawnAndCapture(
    "tar",
    ["-xf", archive, "-C", directory, ...members],
    { timeoutMs: 180_000, maxBytes: 64 * 1024 },
  );
  if (result.error || result.timedOut || result.exitCode !== 0)
    throw new Error(
      `Could not unpack ${path.basename(archive)}: ${(result.stderr || result.error?.message || "tar did not finish").trim().slice(0, 300)}`,
    );
}

function unsupported(tool: string, key: string): Error {
  return new Error(`Fetchlane cannot install ${tool} on ${key} yet.`);
}

export interface YtdlpUpdateInfo {
  installedVersion: string | null;
  latestVersion: string;
  available: boolean;
}

// PyPI and GitHub publish each yt-dlp release together; PyPI answers with a
// small JSON document and is not rate-limited like GitHub's API.
export async function checkYtdlpUpdate(
  installedVersion: string | null,
  fetchFn: typeof fetch = fetch,
): Promise<YtdlpUpdateInfo> {
  const response = await fetchFn("https://pypi.org/pypi/yt-dlp/json", {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok)
    throw new Error(`Update check failed (HTTP ${response.status}).`);
  const latestVersion = (
    (await response.json()) as { info?: { version?: unknown } }
  ).info?.version;
  if (
    typeof latestVersion !== "string" ||
    !/^\d+(\.\d+){2}$/.test(latestVersion)
  )
    throw new Error("Invalid update version.");
  return {
    installedVersion,
    latestVersion,
    available:
      !!installedVersion &&
      compareVersions(latestVersion, installedVersion) > 0,
  };
}

export function compareVersions(left: string, right: string): number {
  const a = left.trim().split(/[.+-]/).map(Number);
  const b = right.trim().split(/[.+-]/).map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}
