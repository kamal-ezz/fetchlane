import type { ProbeFormat } from "@/lib/types";

export function bestSize(
  format: Pick<ProbeFormat, "filesize" | "filesizeApprox">,
): number | null {
  return format.filesize ?? format.filesizeApprox;
}

export function resolutionHeight(resolution: string | null): number {
  const match = resolution?.match(/\d+x(\d+)/);
  return match ? Number.parseInt(match[1], 10) : 0;
}

export function hasVideo(format: ProbeFormat): boolean {
  return Boolean(format.vcodec && format.vcodec !== "none");
}

export function hasAudio(format: ProbeFormat): boolean {
  return Boolean(format.acodec && format.acodec !== "none");
}

function codecShort(
  codec: string | null,
  values: readonly [string, string][],
): string | null {
  if (!codec || codec === "none" || codec === "unknown") return null;
  const normalized = codec.split(".")[0].toLowerCase();
  return (
    values.find(([prefix]) => normalized.startsWith(prefix))?.[1] ??
    normalized.toUpperCase()
  );
}

export function videoCodecLabel(format: ProbeFormat): string | null {
  return codecShort(format.vcodec, [
    ["avc", "H264"],
    ["h264", "H264"],
    ["hev", "H265"],
    ["h265", "H265"],
    ["av0", "AV1"],
    ["av1", "AV1"],
    ["vp9", "VP9"],
    ["vp8", "VP8"],
  ]);
}

export function audioCodecLabel(format: ProbeFormat): string | null {
  return codecShort(format.acodec, [
    ["mp4a", "AAC"],
    ["opus", "Opus"],
    ["vorbis", "Vorbis"],
    ["mp3", "MP3"],
    ["flac", "FLAC"],
  ]);
}

export function typeLabel(format: ProbeFormat): {
  container: string;
  codecs: string;
} {
  const video = videoCodecLabel(format);
  const audio = audioCodecLabel(format);
  return {
    container: (format.ext ?? "—").toUpperCase(),
    codecs: video && audio ? `${video} + ${audio}` : (video ?? audio ?? ""),
  };
}

export function qualityLabel(format: ProbeFormat): string {
  if (!hasVideo(format))
    return hasAudio(format) ? "Audio" : (format.resolution ?? "—");
  const height = resolutionHeight(format.resolution);
  return height > 0 ? `${height}p` : (format.resolution ?? "—");
}

export function dimensions(format: ProbeFormat): string | null {
  return hasVideo(format) && format.resolution?.includes("x")
    ? format.resolution
    : null;
}

export function isCompatible(format: ProbeFormat): boolean {
  const video = videoCodecLabel(format);
  const audio = audioCodecLabel(format);
  return (
    format.ext === "mp4" &&
    video === "H264" &&
    (audio === null || audio === "AAC")
  );
}

// Segmented streams (HLS, DASH fragments) download as hundreds of separate
// requests, so a short network blip can fail them, and some YouTube HLS
// streams carry frames without timestamps that break the final merge.
const SEGMENTED_PROTOCOL_RE = /m3u8|dash|ism|f4m/i;

export function isSegmented(format: ProbeFormat): boolean {
  return SEGMENTED_PROTOCOL_RE.test(format.protocol ?? "");
}

export function preferFormat(a: ProbeFormat, b: ProbeFormat): boolean {
  const aCombined = hasVideo(a) && hasAudio(a);
  const bCombined = hasVideo(b) && hasAudio(b);
  if (aCombined !== bCombined) return aCombined;
  // HLS advertises peak bitrate and direct files their average, so bitrate
  // alone would always pick the segmented variant of the same quality.
  if (isSegmented(a) !== isSegmented(b)) return !isSegmented(a);
  return (
    (a.tbr ?? a.abr ?? bestSize(a) ?? 0) > (b.tbr ?? b.abr ?? bestSize(b) ?? 0)
  );
}

export function summarizeUrl(value: string): string {
  try {
    const parsed = new URL(value);
    const parts = decodeURIComponent(parsed.pathname)
      .replace(/\/+$/, "")
      .split("/")
      .filter(Boolean);
    let path = parts.at(-1) ?? null;
    if (
      path &&
      ["watch", "play", "video", "embed"].includes(path.toLowerCase())
    )
      path = parts.at(-2) ?? path;
    return path && path.length <= 90
      ? path.replace(/[-_]+/g, " ")
      : parsed.hostname;
  } catch {
    return value;
  }
}

export function displaySourceLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.split("/").filter(Boolean).slice(-2).join("/");
    return path ? `${parsed.hostname}/${path}` : parsed.hostname;
  } catch {
    return url;
  }
}
