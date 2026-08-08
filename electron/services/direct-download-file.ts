import { link, stat, unlink } from "node:fs/promises";
import * as path from "node:path";
import type { DirectDownloadCheckpoint } from "./direct-download.types";

interface NewCheckpointOptions {
  jobId: string;
  url: string;
  sourceFilename: string;
  outputDir: string;
  title: string | null;
  outputTemplate: string | null;
  etag: string | null;
  lastModified: string | null;
  totalBytes: number | null;
  onCheckpoint: (checkpoint: DirectDownloadCheckpoint) => void;
}

export type DownloadOutputOptions = Pick<
  NewCheckpointOptions,
  "url" | "sourceFilename" | "outputDir" | "title" | "outputTemplate"
>;

export async function createDownloadOutputPath(
  options: DownloadOutputOptions,
): Promise<string> {
  const filename = preferredFilename(
    options.url,
    options.title,
    options.outputTemplate,
    options.sourceFilename,
  );
  return availableOutputPath(path.join(options.outputDir, filename));
}

export async function createDirectDownloadCheckpoint(
  options: NewCheckpointOptions,
): Promise<DirectDownloadCheckpoint> {
  const outputPath = await createDownloadOutputPath(options);
  const checkpoint: DirectDownloadCheckpoint = {
    jobId: options.jobId,
    url: options.url,
    tempPath: path.join(
      options.outputDir,
      `.${path.basename(outputPath)}.${options.jobId}.part`,
    ),
    outputPath,
    etag: options.etag,
    lastModified: options.lastModified,
    totalBytes: options.totalBytes,
    parts: [],
    phase: "downloading",
  };
  options.onCheckpoint(checkpoint);
  return checkpoint;
}

export async function finalizeDirectDownload(
  checkpoint: DirectDownloadCheckpoint,
  onCheckpoint: (checkpoint: DirectDownloadCheckpoint) => void,
): Promise<string> {
  validateDirectDownloadCheckpointPaths(checkpoint);
  const outputPath = await publishAvailableOutput(
    checkpoint.tempPath,
    checkpoint.outputPath,
    (selectedPath) => {
      checkpoint = {
        ...checkpoint,
        outputPath: selectedPath,
        phase: "published",
      };
      onCheckpoint(checkpoint);
    },
  );
  return outputPath;
}

export async function discardDirectDownload(
  checkpoint: DirectDownloadCheckpoint | null,
): Promise<void> {
  if (!checkpoint) return;
  validateDirectDownloadCheckpointPaths(checkpoint);
  try {
    await unlink(checkpoint.tempPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export function validateDirectDownloadCheckpointPaths(
  checkpoint: DirectDownloadCheckpoint,
): void {
  const outputDir = path.resolve(path.dirname(checkpoint.outputPath));
  const tempPath = path.resolve(checkpoint.tempPath);
  if (
    path.dirname(tempPath) !== outputDir ||
    !path.basename(tempPath).endsWith(`.${checkpoint.jobId}.part`) ||
    !isJobId(checkpoint.jobId)
  ) {
    throw new Error("Invalid direct-download checkpoint paths.");
  }
}

export async function directDownloadFileSize(
  target: string,
): Promise<number | null> {
  try {
    return (await stat(target)).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export function filenameFromResponse(
  response: { headers: { get(name: string): string | null } },
  url: string,
): string {
  const responseName = contentDispositionFilename(
    response.headers.get("content-disposition"),
  );
  const urlName = filenameFromUrl(url);
  const sourceName = sanitizeFilename(responseName ?? urlName ?? "download");
  const extension =
    path.extname(sourceName) ||
    contentTypeExtension(response.headers.get("content-type"));
  return limitFilename(
    path.extname(sourceName) ? sourceName : `${sourceName}${extension}`,
    240,
  );
}

export async function availableOutputPath(candidate: string): Promise<string> {
  if (!(await pathExists(candidate))) return candidate;
  for (let copy = 2; ; copy++) {
    const next = copyOutputPath(candidate, copy);
    if (!(await pathExists(next))) return next;
  }
}

export async function publishAvailableOutput(
  sourcePath: string,
  candidate: string,
  onSelected: (outputPath: string) => void = () => undefined,
): Promise<string> {
  for (let copy = 1; ; copy++) {
    const outputPath = copy === 1 ? candidate : copyOutputPath(candidate, copy);
    try {
      await link(sourcePath, outputPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    try {
      onSelected(outputPath);
      await unlink(sourcePath);
    } catch (error) {
      await unlink(outputPath).catch(() => undefined);
      throw error;
    }
    return outputPath;
  }
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

function preferredFilename(
  url: string,
  title: string | null,
  outputTemplate: string | null,
  fallback: string,
): string {
  const urlName = filenameFromUrl(url);
  const sourceName = sanitizeFilename(fallback || urlName || "download");
  const extension = path.extname(sourceName);
  const titleName = title?.trim()
    ? sanitizeFilename(title)
    : path.parse(sourceName).name;
  const copySuffix = outputTemplate?.match(/\s\(copy \d+\)/)?.[0] ?? "";
  const withSuffix = titleName.endsWith(copySuffix)
    ? titleName
    : `${titleName}${copySuffix}`;
  const filename =
    extension && !withSuffix.toLowerCase().endsWith(extension.toLowerCase())
      ? `${withSuffix}${extension}`
      : withSuffix;
  return limitFilename(sanitizeFilename(filename), 240) || "download";
}

function limitFilename(value: string, maxBytes: number): string {
  if (Buffer.byteLength(value) <= maxBytes) return value;
  const extension = path.extname(value);
  const extensionBytes = Buffer.byteLength(extension);
  if (extensionBytes >= maxBytes) return utf8Prefix(value, maxBytes);
  return `${utf8Prefix(value.slice(0, -extension.length), maxBytes - extensionBytes)}${extension}`;
}

function contentDispositionFilename(value: string | null): string | null {
  if (!value) return null;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(value)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded.trim().replace(/^"|"$/g, ""));
    } catch {
      return encoded.trim();
    }
  }
  return /filename="?([^";]+)"?/i.exec(value)?.[1]?.trim() ?? null;
}

function filenameFromUrl(value: string): string | null {
  const basename = path.posix.basename(new URL(value).pathname);
  if (!basename) return null;
  try {
    return decodeURIComponent(basename);
  } catch {
    return basename;
  }
}

function sanitizeFilename(value: string): string {
  const sanitized = value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(sanitized)
    ? `_${sanitized}`
    : sanitized;
}

function contentTypeExtension(contentType: string | null): string {
  const normalized = contentType?.split(";", 1)[0]?.trim().toLowerCase();
  const extensions: Record<string, string> = {
    "audio/aac": ".aac",
    "audio/flac": ".flac",
    "audio/mpeg": ".mp3",
    "audio/mp4": ".m4a",
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/webm": ".webm",
  };
  return normalized ? (extensions[normalized] ?? "") : "";
}

function copyOutputPath(candidate: string, copy: number): string {
  const parsed = path.parse(candidate);
  return path.join(parsed.dir, `${parsed.name} (copy ${copy})${parsed.ext}`);
}

function utf8Prefix(value: string, maxBytes: number): string {
  let result = "";
  let bytes = 0;
  for (const character of value) {
    const characterBytes = Buffer.byteLength(character);
    if (bytes + characterBytes > maxBytes) break;
    result += character;
    bytes += characterBytes;
  }
  return result;
}

function isJobId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}
