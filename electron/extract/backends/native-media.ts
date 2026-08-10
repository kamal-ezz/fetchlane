import type { ProbeFormat, ProbeResult } from "../../services/ytdlp";
import { readBodyCapped } from "../http";
import {
  ExtractionFailure,
  type ExtractionBackend,
  type ExtractionResult,
  type ResolvedMediaSource,
} from "../types";

const TITLE_MAX_LENGTH = 96;

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value
        .map(asRecord)
        .filter((entry): entry is Record<string, unknown> => entry !== null)
    : [];
}

export function stringValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function millisecondsValue(value: unknown): number | null {
  const duration = numberValue(value);
  return duration === null ? null : duration / 1000;
}

export function firstApiErrorMessage(
  root: Record<string, unknown>,
): string | null {
  return stringValue(records(root.errors)[0]?.message);
}

export function unsupportedFailure(
  backend: ExtractionBackend,
  reason: string,
): ExtractionFailure {
  return new ExtractionFailure(reason, {
    kind: "unsupported",
    reason,
    backend,
  });
}

export function httpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(decodeHtml(value));
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

export function decodeHtml(value: string): string {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");
}

export function htmlAttribute(tag: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(
    `\\b${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i",
  ).exec(tag);
  return match ? decodeHtml(match[1] ?? match[2] ?? match[3] ?? "") : null;
}

export function metaContent(html: string, property: string): string | null {
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    const key = htmlAttribute(tag, "property") ?? htmlAttribute(tag, "name");
    if (key?.toLowerCase() !== property.toLowerCase()) continue;
    return htmlAttribute(tag, "content");
  }
  return null;
}

export async function readJson(
  response: Response,
  service: string,
): Promise<Record<string, unknown>> {
  const value = await readJsonValue(response, service);
  const result = asRecord(value);
  if (!result) throw new Error(`${service} returned incomplete data.`);
  return result;
}

export async function readJsonValue(
  response: Response,
  service: string,
): Promise<unknown> {
  let value: unknown;
  try {
    value = JSON.parse(await readBodyCapped(response)) as unknown;
  } catch {
    throw new Error(`${service} returned invalid JSON.`);
  }
  return value;
}

export function compactTitle(value: string | null, fallback: string): string {
  const normalized = value?.replace(/\s+/g, " ").trim() ?? "";
  if (!normalized) return fallback;
  if (normalized.length <= TITLE_MAX_LENGTH) return normalized;
  return `${normalized.slice(0, TITLE_MAX_LENGTH - 1).trimEnd()}…`;
}

interface NativeMediaResultOptions {
  backend: ExtractionBackend;
  requestedUrl: string;
  title: string;
  uploader?: string | null;
  duration?: number | null;
  thumbnail?: string | null;
  sources: ResolvedMediaSource[];
  warnings?: string[];
}

export function nativeMediaResult({
  backend,
  requestedUrl,
  title,
  uploader = null,
  duration = null,
  thumbnail = null,
  sources,
  warnings = [],
}: NativeMediaResultOptions): ExtractionResult {
  const formats: ProbeFormat[] = sources.map((source, index) => ({
    formatId: source.formatId ?? `${source.kind}-${index + 1}`,
    ext:
      source.kind === "hls" || source.kind === "dash"
        ? "mp4"
        : fileExt(source.url),
    resolution: source.resolution ?? null,
    fps: source.fps ?? null,
    vcodec: source.vcodec ?? null,
    acodec: source.acodec ?? null,
    filesize: source.filesize ?? null,
    filesizeApprox: null,
    tbr: source.tbr ?? null,
    abr: source.abr ?? null,
    note:
      source.kind === "hls"
        ? "HLS manifest"
        : source.kind === "dash"
          ? "DASH manifest"
          : "Direct media",
  }));
  const probe: ProbeResult = {
    kind: "video",
    title,
    uploader,
    duration,
    thumbnail,
    formats,
    entries: [],
    originalUrl: requestedUrl,
  };
  return {
    requestedUrl,
    backend,
    capability: { kind: "supported", reason: null, backend },
    probe,
    sources,
    warnings,
  };
}

function fileExt(url: string): string | null {
  const match = /\.([a-z0-9]{2,5})(?:$|[?#])/i.exec(url);
  return match?.[1]?.toLowerCase() ?? null;
}
