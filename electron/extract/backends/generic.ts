import type { ProbeFormat, ProbeResult } from "../../ytdlp";
import { probeFetch, readBodyCapped } from "../http";
import {
  ExtractionFailure,
  type ExtractionBackendModule,
  type ExtractionContext,
  type ExtractionResult,
  type ResolvedMediaSource,
} from "../types";

const DIRECT_MEDIA_RE = /\.(mp4|webm|m4v|mov|mp3|m4a|aac|flac|wav)(?:$|\?)/i;
const HLS_RE = /\.m3u8(?:$|\?)/i;
const DASH_RE = /\.mpd(?:$|\?)/i;

export class GenericProbeBackend implements ExtractionBackendModule {
  readonly id = "generic" as const;

  canHandle(_url: URL): boolean {
    return true;
  }

  async probe(url: string, _ctx: ExtractionContext): Promise<ExtractionResult | null> {
    const response = await probeFetch(url, {
      headers: { "User-Agent": "Fetchlane/1.0 (+generic-probe)" },
      redirect: "follow",
    });
    if (!response.ok) {
      throw new Error(`Generic probe failed with HTTP ${response.status}.`);
    }

    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    const finalUrl = response.url || url;

    const directSource = sourceFromUrl(finalUrl, contentType, "source-1");
    if (directSource) {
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
    const thumbnail = firstNonEmpty(
      matchMeta(html, "og:image"),
      matchMeta(html, "twitter:image"),
    );

    return buildFallbackResult(url, finalUrl, sources[0], {
      title,
      thumbnail,
      extraSources: sources.slice(1),
    });
  }
}

export function buildFallbackResult(
  originalUrl: string,
  resolvedPageUrl: string,
  firstSource: ResolvedMediaSource,
  options: {
    title: string | null;
    thumbnail: string | null;
    extraSources?: ResolvedMediaSource[];
  },
): ExtractionResult {
  const sources = [firstSource, ...(options.extraSources ?? [])];
  const formats = sources.map((source, index) => sourceToFormat(source, index + 1));
  const probe: ProbeResult = {
    kind: "video",
    title: options.title,
    uploader: null,
    duration: null,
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
      reason: "Fetchlane found downloadable media sources directly in the page.",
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
  if (
    normalized.includes("widevine") ||
    normalized.includes("fairplay") ||
    normalized.includes("encrypted-media") ||
    normalized.includes("license server") ||
    normalized.includes("drm")
  ) {
    return new ExtractionFailure(
      "This page appears to use DRM, so Fetchlane cannot download it.",
      {
        kind: "drm",
        reason: "The page contains DRM-related media hints but no direct media source.",
        backend: "generic",
      },
    );
  }
  if (
    normalized.includes("sign in") ||
    normalized.includes("log in") ||
    normalized.includes("login to continue") ||
    normalized.includes("members only") ||
    normalized.includes("subscription required")
  ) {
    return new ExtractionFailure(
      "This page looks like it needs login or subscription access.",
      {
        kind: "auth",
        reason: "The page appears to gate playback behind authentication.",
        backend: "generic",
      },
    );
  }
  if (
    normalized.includes("captcha") ||
    normalized.includes("access denied") ||
    normalized.includes("cloudflare") ||
    normalized.includes("bot verification") ||
    normalized.includes("too many requests")
  ) {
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
      reason: "No obvious downloadable media source was discovered in the page markup.",
      backend: "generic",
    },
  );
}

export function discoverSources(html: string, baseUrl: string): ResolvedMediaSource[] {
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
  if (HLS_RE.test(rawUrl) || contentType.includes("application/vnd.apple.mpegurl")) {
    return { url: rawUrl, kind: "hls", formatId };
  }
  if (DASH_RE.test(rawUrl) || contentType.includes("application/dash+xml")) {
    return { url: rawUrl, kind: "dash", formatId };
  }
  if (DIRECT_MEDIA_RE.test(rawUrl) || contentType.startsWith("video/") || contentType.startsWith("audio/")) {
    return { url: rawUrl, kind: "direct", formatId };
  }
  return null;
}

function sourceToFormat(source: ResolvedMediaSource, index: number): ProbeFormat {
  const ext = inferExt(source.url, source.kind);
  const isAudio = /^(mp3|m4a|aac|flac|wav)$/i.test(ext ?? "");
  return {
    formatId: source.formatId ?? `source-${index}`,
    ext,
    resolution: isAudio ? null : source.kind === "direct" ? "Direct" : source.kind.toUpperCase(),
    fps: null,
    vcodec: isAudio ? "none" : null,
    acodec: isAudio ? "unknown" : null,
    filesize: null,
    filesizeApprox: null,
    tbr: null,
    abr: null,
    note:
      source.kind === "hls"
        ? "HLS manifest"
        : source.kind === "dash"
          ? "DASH manifest"
          : "Direct media file",
  };
}

function inferExt(url: string, kind: ResolvedMediaSource["kind"]): string | null {
  const clean = url.split("?")[0];
  const m = /\.([a-z0-9]+)$/i.exec(clean);
  if (m) return m[1].toLowerCase();
  if (kind === "hls") return "m3u8";
  if (kind === "dash") return "mpd";
  return null;
}

function sanitizeCandidate(raw: string, baseUrl: string): string | null {
  if (!raw || raw.startsWith("data:") || raw.startsWith("blob:")) return null;
  try {
    return new URL(raw, baseUrl).toString();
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
    if (value && value.trim()) return value.trim();
  }
  return null;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
