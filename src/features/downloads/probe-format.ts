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
    ["vp09", "VP9"],
    ["vp8", "VP8"],
    ["vp08", "VP8"],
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

// One entry per visibly different option; among equivalent ones (for example
// the HLS and direct variants of the same YouTube quality) keep the better.
export function distinctFormats(all: readonly ProbeFormat[]): ProbeFormat[] {
  const eligible = all.filter((f) => {
    if (f.ext === "mhtml") return false;
    return all.length > 1 ? hasVideo(f) || hasAudio(f) : true;
  });
  const byKey = new Map<string, ProbeFormat>();
  for (const f of eligible) {
    const key = hasVideo(f)
      ? `v|${resolutionHeight(f.resolution)}|${f.ext}|${videoCodecLabel(f)}|${f.fps ?? ""}`
      : `a|${f.ext}|${audioCodecLabel(f)}`;
    const current = byKey.get(key);
    if (!current || preferFormat(f, current)) byKey.set(key, f);
  }
  const distinct = [...byKey.values()];
  // A segmented stream is also redundant when a direct file of the same
  // quality exists in another container (YouTube's VP9 HLS in mp4 vs webm).
  const directQualities = new Set(
    distinct.filter((f) => !isSegmented(f)).map(qualityKey),
  );
  return distinct.filter(
    (f) => !isSegmented(f) || !directQualities.has(qualityKey(f)),
  );
}

function qualityKey(format: ProbeFormat): string {
  return hasVideo(format)
    ? `v|${resolutionHeight(format.resolution)}|${videoCodecLabel(format)}|${format.fps ?? ""}`
    : `a|${audioCodecLabel(format)}`;
}

export function recommendedFormatId(
  formats: readonly ProbeFormat[],
): string | null {
  const video = formats.filter(hasVideo);
  if (!video.length) return formats[0]?.formatId ?? null;
  const byHeightDesc = (a: ProbeFormat, b: ProbeFormat) =>
    resolutionHeight(b.resolution) - resolutionHeight(a.resolution);
  const compat1080 = video
    .filter((f) => isCompatible(f) && resolutionHeight(f.resolution) <= 1080)
    .sort(byHeightDesc);
  if (compat1080.length) return compat1080[0].formatId;
  const mp4 = video.filter((f) => f.ext === "mp4").sort(byHeightDesc);
  if (mp4.length) return mp4[0].formatId;
  return [...video].sort(byHeightDesc)[0].formatId;
}

// yt-dlp's selector for a chosen format. Video-only formats need an audio
// track; pairing MP4 video with AAC (m4a) lets yt-dlp merge into a plain MP4
// that plays everywhere, where its "best" audio (Opus) would force MKV. When
// no matching audio exists, any audio is better than failing.
export function formatSelector(format: ProbeFormat): string {
  const id = format.formatId;
  if (!hasVideo(format) || hasAudio(format)) return id;
  const audioExt = { mp4: "m4a", webm: "webm" }[format.ext ?? ""];
  return audioExt
    ? `${id}+bestaudio[ext=${audioExt}]/${id}+bestaudio/${id}`
    : `${id}+bestaudio/${id}`;
}
