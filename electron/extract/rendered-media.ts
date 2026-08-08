import type { ResolvedMediaSource } from "./types";

const MAX_RENDERED_MEDIA = 128;
const MAX_MEDIA_URLS = 16;
const MAX_SIZE_PROBES = 12;
const SIZE_PROBE_CONCURRENCY = 3;

export interface RenderedMediaMetadata {
  urls: string[];
  kind: "audio" | "video";
  width: number | null;
  height: number | null;
  duration: number | null;
  mediaType: string | null;
}

export function parseRenderedMedia(value: unknown): RenderedMediaMetadata[] {
  if (!Array.isArray(value)) return [];
  const media: RenderedMediaMetadata[] = [];
  for (const entry of value.slice(0, MAX_RENDERED_MEDIA)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const kind = record.kind === "audio" ? "audio" : "video";
    const urls = Array.isArray(record.urls)
      ? record.urls
          .slice(0, MAX_MEDIA_URLS)
          .filter((url): url is string => isMediaUrl(url))
      : [];
    if (!urls.length) continue;
    media.push({
      urls,
      kind,
      width: positiveNumber(record.width),
      height: positiveNumber(record.height),
      duration: positiveNumber(record.duration),
      mediaType: nonEmptyString(record.mediaType),
    });
  }
  return media;
}

export function enrichRenderedSources(
  sources: readonly ResolvedMediaSource[],
  media: readonly RenderedMediaMetadata[],
): ResolvedMediaSource[] {
  const metadataByUrl = new Map<string, RenderedMediaMetadata>();
  for (const metadata of media) {
    for (const url of metadata.urls)
      metadataByUrl.set(normalizeUrl(url), metadata);
  }
  return sources.map((source) => {
    const metadata = metadataByUrl.get(normalizeUrl(source.url));
    if (!metadata) return source;
    const codecs = codecsFromMediaType(metadata.mediaType);
    return {
      ...source,
      resolution:
        metadata.width && metadata.height
          ? `${metadata.width}x${metadata.height}`
          : source.resolution,
      vcodec:
        metadata.kind === "audio"
          ? "none"
          : (codecs.video ?? source.vcodec ?? "unknown"),
      acodec: codecs.audio ?? source.acodec ?? "unknown",
    };
  });
}

export function renderedDuration(
  media: readonly RenderedMediaMetadata[],
): number | null {
  const durations = media
    .map((item) => item.duration)
    .filter((duration): duration is number => duration !== null);
  return durations.length ? Math.max(...durations) : null;
}

export async function enrichDirectSourceSizes(
  sources: readonly ResolvedMediaSource[],
  resolveSize: (source: ResolvedMediaSource) => Promise<number | null>,
): Promise<ResolvedMediaSource[]> {
  const resolved = [...sources];
  const candidates = sources
    .map((source, index) => ({ source, index }))
    .filter(({ source }) => source.kind === "direct" && !source.filesize)
    .slice(0, MAX_SIZE_PROBES);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(SIZE_PROBE_CONCURRENCY, candidates.length) },
    async () => {
      for (;;) {
        const candidate = candidates[cursor++];
        if (!candidate) return;
        const filesize = await resolveSize(candidate.source);
        if (filesize !== null) {
          resolved[candidate.index] = { ...candidate.source, filesize };
        }
      }
    },
  );
  await Promise.all(workers);
  return resolved;
}

function codecsFromMediaType(mediaType: string | null): {
  video: string | null;
  audio: string | null;
} {
  const raw = /codecs\s*=\s*["']([^"']+)/i.exec(mediaType ?? "")?.[1];
  let video: string | null = null;
  let audio: string | null = null;
  for (const codec of raw?.split(",").map((value) => value.trim()) ?? []) {
    if (/^(?:avc|hvc|hev|vp0?[89]|av0?1)/i.test(codec)) video ??= codec;
    else if (/^(?:mp4a|aac|opus|vorbis|mp3|flac)/i.test(codec)) audio ??= codec;
  }
  return { video, audio };
}

function isMediaUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizeUrl(value: string): string {
  const url = new URL(value);
  url.hash = "";
  return url.toString();
}

function positiveNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
