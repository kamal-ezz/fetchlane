import type { ProbeFormat, ProbeResult } from "../../services/ytdlp";
import { probeFetch, readBodyCapped } from "../http";
import {
  ExtractionFailure,
  type ExtractionBackendModule,
  type ExtractionContext,
  type ExtractionResult,
  type ResolvedMediaSource,
} from "../types";
import { detectDocumentRestriction } from "../classify";

const DIRECT_MEDIA_RE = /\.(mp4|webm|m4v|mov|mp3|m4a|aac|flac|wav)(?:$|\?)/i;
const HLS_RE = /\.m3u8(?:$|\?)/i;
const DASH_RE = /\.mpd(?:$|\?)/i;

export class GenericProbeBackend implements ExtractionBackendModule {
  readonly id = "generic" as const;

  canHandle(_url: URL): boolean {
    return true;
  }

  async probe(
    url: string,
    _ctx: ExtractionContext,
  ): Promise<ExtractionResult | null> {
    const response = await probeFetch(url, {
      headers: { "User-Agent": "Fetchlane/1.0 (+generic-probe)" },
    });
    if (!response.ok) {
      throw new Error(`Generic probe failed with HTTP ${response.status}.`);
    }

    const contentType =
      response.headers.get("content-type")?.toLowerCase() ?? "";
    const finalUrl = response.url || url;

    const directSource = sourceFromUrl(finalUrl, contentType, "source-1");
    if (directSource) {
      const filesize = mediaResponseSize(
        response.headers.get("content-range"),
        response.headers.get("content-length"),
      );
      if (filesize !== null) directSource.filesize = filesize;
      return buildFallbackResult(url, finalUrl, directSource, {
        title: null,
        thumbnail: null,
      });
    }

    const html = await readBodyCapped(response);
    const sources = discoverSources(html, finalUrl);
    if (!sources.length) {
      throw classifyGenericFailure(html);
    }

    const title = firstNonEmpty(
      matchMeta(html, "og:title"),
      matchMeta(html, "twitter:title"),
      matchTagContent(html, "title"),
    );
    const thumbnail = resolveThumbnailUrl(
      firstNonEmpty(
        matchMeta(html, "og:image"),
        matchMeta(html, "twitter:image"),
      ),
      finalUrl,
    );

    return buildFallbackResult(url, finalUrl, sources[0], {
      title,
      thumbnail,
      extraSources: sources.slice(1),
    });
  }
}

export function resolveThumbnailUrl(
  thumbnail: string | null,
  baseUrl: string,
): string | null {
  return thumbnail ? sanitizeCandidate(thumbnail, baseUrl) : null;
}

export function buildFallbackResult(
  originalUrl: string,
  resolvedPageUrl: string,
  firstSource: ResolvedMediaSource,
  options: {
    title: string | null;
    thumbnail: string | null;
    duration?: number | null;
    extraSources?: ResolvedMediaSource[];
  },
): ExtractionResult {
  const sources = [firstSource, ...(options.extraSources ?? [])];
  const formats = sources.map((source, index) =>
    sourceToFormat(source, index + 1),
  );
  const probe: ProbeResult = {
    kind: "video",
    title: options.title,
    uploader: null,
    duration: options.duration ?? null,
    thumbnail: options.thumbnail,
    formats,
    entries: [],
    originalUrl,
  };
  return {
    requestedUrl: originalUrl,
    backend: "generic",
    capability: {
      kind: "fallback",
      backend: "generic",
      reason:
        "Fetchlane found downloadable media sources directly in the page.",
    },
    probe,
    sources,
    warnings: [
      `Resolved from page source at ${resolvedPageUrl}.`,
      "Generic fallback results may expose fewer quality details than native yt-dlp extraction.",
    ],
  };
}

export function classifyGenericFailure(html: string): ExtractionFailure {
  const normalized = html.toLowerCase();
  const restrictionKind = detectDocumentRestriction(normalized);
  if (restrictionKind === "drm") {
    return new ExtractionFailure(
      "This page appears to use DRM, so Fetchlane cannot download it.",
      {
        kind: "drm",
        reason:
          "The page contains DRM-related media hints but no direct media source.",
        backend: "generic",
      },
    );
  }
  if (restrictionKind === "auth") {
    return new ExtractionFailure(
      "This page looks like it needs login or subscription access.",
      {
        kind: "auth",
        reason: "The page appears to gate playback behind authentication.",
        backend: "generic",
      },
    );
  }
  if (restrictionKind === "blocked") {
    return new ExtractionFailure(
      "The site appears to be blocking automated access right now.",
      {
        kind: "blocked",
        reason: "The page appears to contain a block or anti-bot challenge.",
        backend: "generic",
      },
    );
  }
  return new ExtractionFailure(
    "Fetchlane could not find direct media, HLS, or DASH sources in this page.",
    {
      kind: "unsupported",
      reason:
        "No obvious downloadable media source was discovered in the page markup.",
      backend: "generic",
    },
  );
}

export function discoverSources(
  html: string,
  baseUrl: string,
): ResolvedMediaSource[] {
  const candidates = new Map<string, ResolvedMediaSource>();
  let formatCounter = 1;
  for (const match of html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
    const candidate = sanitizeCandidate(match[1], baseUrl);
    if (!candidate) continue;
    const source = sourceFromUrl(candidate, "", `source-${formatCounter}`);
    if (!source) continue;
    if (!candidates.has(source.url)) {
      candidates.set(source.url, source);
      formatCounter++;
    }
  }
  for (const match of html.matchAll(/https?:\\\/\\\/[^"'\\\s]+/gi)) {
    const candidate = match[0].replace(/\\\//g, "/");
    const source = sourceFromUrl(candidate, "", `source-${formatCounter}`);
    if (!source) continue;
    if (!candidates.has(source.url)) {
      candidates.set(source.url, source);
      formatCounter++;
    }
  }
  return [...candidates.values()];
}

export function sourceFromUrl(
  rawUrl: string,
  contentType: string,
  formatId: string,
): ResolvedMediaSource | null {
  if (
    HLS_RE.test(rawUrl) ||
    contentType.includes("application/vnd.apple.mpegurl")
  ) {
    return { url: rawUrl, kind: "hls", formatId };
  }
  if (DASH_RE.test(rawUrl) || contentType.includes("application/dash+xml")) {
    return { url: rawUrl, kind: "dash", formatId };
  }
  if (
    DIRECT_MEDIA_RE.test(rawUrl) ||
    contentType.startsWith("video/") ||
    contentType.startsWith("audio/")
  ) {
    return { url: rawUrl, kind: "direct", formatId };
  }
  return null;
}

function sourceToFormat(
  source: ResolvedMediaSource,
  index: number,
): ProbeFormat {
  const ext = inferExt(source.url, source.kind);
  const isAudio = /^(mp3|m4a|aac|flac|wav)$/i.test(ext ?? "");
  return {
    formatId: source.formatId ?? `source-${index}`,
    ext,
    resolution:
      source.resolution ??
      (isAudio
        ? null
        : source.kind === "direct"
          ? "Direct"
          : source.kind.toUpperCase()),
    fps: source.fps ?? null,
    vcodec: source.vcodec ?? (isAudio ? "none" : null),
    acodec: source.acodec ?? (isAudio ? "unknown" : null),
    filesize: source.filesize ?? null,
    filesizeApprox: null,
    tbr: source.tbr ?? null,
    abr: source.abr ?? null,
    note:
      source.kind === "hls"
        ? "HLS manifest"
        : source.kind === "dash"
          ? "DASH manifest"
          : "Direct media file",
  };
}

export function mediaResponseSize(
  contentRange: string | null | undefined,
  contentLength: string | null | undefined,
): number | null {
  const rangeTotal = /\bbytes\s+\d+-\d+\/(\d+|\*)/i.exec(
    contentRange ?? "",
  )?.[1];
  if (rangeTotal && rangeTotal !== "*") return validByteCount(rangeTotal);
  return validByteCount(contentLength);
}

function validByteCount(value: string | null | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const bytes = Number(value);
  return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null;
}

function inferExt(
  url: string,
  kind: ResolvedMediaSource["kind"],
): string | null {
  const clean = url.split("?")[0];
  const m = /\.([a-z0-9]+)$/i.exec(clean);
  if (m) return m[1].toLowerCase();
  if (kind === "hls") return "m3u8";
  if (kind === "dash") return "mpd";
  return null;
}

export function sanitizeCandidate(
  raw: string | undefined,
  baseUrl: string,
): string | null {
  if (!raw || raw.startsWith("data:") || raw.startsWith("blob:")) return null;
  try {
    const candidate = new URL(raw, baseUrl);
    return candidate.protocol === "http:" || candidate.protocol === "https:"
      ? candidate.toString()
      : null;
  } catch {
    return null;
  }
}

function matchMeta(html: string, name: string): string | null {
  const escaped = escapeRegex(name);
  const patterns = [
    new RegExp(
      `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["'][^>]*>`,
      "i",
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["'][^>]*>`,
      "i",
    ),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(html);
    if (match?.[1]) return decodeHtml(match[1]);
  }
  return null;
}

function matchTagContent(html: string, tag: string): string | null {
  const match = new RegExp(`<${tag}[^>]*>([^<]+)</${tag}>`, "i").exec(html);
  return match?.[1] ? decodeHtml(match[1]) : null;
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function firstNonEmpty(...values: Array<string | null>): string | null {
  for (const value of values) {
    if (value?.trim()) return value.trim();
  }
  return null;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
