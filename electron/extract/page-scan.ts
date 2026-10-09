// A static, browser-free scan for media a page references directly: <video>
// and <source> elements, Open Graph and JSON-LD video metadata, and stream
// URLs written into inline scripts. Embedded players are followed through
// their <iframe> so the stream can be requested with the Referer its host
// expects. Nothing is executed, so pages that assemble the stream URL at
// runtime or hide it behind obfuscated code are out of reach by design.

export type MediaKind = "hls" | "dash" | "file";
export type MediaSource = "video-tag" | "meta" | "json-ld" | "script";

export interface MediaCandidate {
  url: string;
  kind: MediaKind;
  source: MediaSource;
  // The document that referenced the media; sent as Referer when fetching it.
  pageUrl: string;
}

export interface HtmlScan {
  title: string | null;
  media: MediaCandidate[];
  frames: string[];
}

export interface PageScan {
  title: string | null;
  media: MediaCandidate[];
}

export type PageFetcher = (
  url: string,
  referer: string | null,
) => Promise<{ html: string; url: string } | null>;

export interface PageScanOptions {
  maxDepth?: number;
  maxPages?: number;
}

const MEDIA_EXTENSION = /\.(m3u8|mpd|mp4|m4v|webm|mov)$/i;
const SCRIPT_MEDIA_URL =
  /(?:https?:)?\/\/[^\s"'<>\\`]+?\.(?:m3u8|mpd|mp4|m4v|webm|mov)(?:\?[^\s"'<>\\`]*)?(?=["'\s<>\\`]|$)/gi;
// Standard IAB display-ad sizes; creatives are commonly named after them.
const AD_SIZE_IN_URL =
  /(?:^|\D)(?:728x90|970x90|970x250|468x60|320x50|320x100|300x250|336x280|300x600|160x600)(?:\D|$)/i;
const META_VIDEO_KEYS = new Set([
  "og:video",
  "og:video:url",
  "og:video:secure_url",
  "twitter:player:stream",
]);
const SOURCE_RANK: Record<MediaSource, number> = {
  "video-tag": 0,
  meta: 1,
  "json-ld": 2,
  script: 3,
};
const KIND_RANK: Record<MediaKind, number> = { hls: 0, dash: 1, file: 2 };

export function scanHtml(html: string, pageUrl: string): HtmlScan {
  const media: MediaCandidate[] = [];
  const frames: string[] = [];
  const addMedia = (raw: string, source: MediaSource, type?: string) => {
    const url = resolveUrl(raw, pageUrl);
    if (!url) return;
    const kind = mediaKind(url, type);
    if (kind && !AD_SIZE_IN_URL.test(decodeURIComponent(url))) {
      media.push({ url, kind, source, pageUrl });
    }
  };
  const addFrame = (raw: string) => {
    const url = resolveUrl(raw, pageUrl);
    if (url && url !== pageUrl) frames.push(url);
  };

  for (const tag of tags(html, "video|source")) {
    const src = tag.attrs.src ?? tag.attrs["data-src"];
    if (src) addMedia(src, "video-tag", tag.attrs.type);
  }
  for (const tag of tags(html, "meta")) {
    const key = (tag.attrs.property ?? tag.attrs.name ?? "").toLowerCase();
    if (META_VIDEO_KEYS.has(key) && tag.attrs.content) {
      addMedia(tag.attrs.content, "meta", metaType(html));
    }
  }
  for (const node of jsonLdNodes(html)) {
    if (typeof node.contentUrl === "string") {
      addMedia(node.contentUrl, "json-ld", optionalText(node.encodingFormat));
    }
    if (typeof node.embedUrl === "string") addFrame(node.embedUrl);
  }
  for (const tag of tags(html, "iframe")) {
    const src = tag.attrs.src ?? tag.attrs["data-src"];
    if (src) addFrame(src);
  }
  for (const script of scriptBodies(html)) {
    const text = script.replace(/\\\//g, "/");
    for (const match of text.matchAll(SCRIPT_MEDIA_URL)) {
      addMedia(match[0], "script");
    }
  }

  return {
    title: pageTitle(html),
    media: rankMedia(media),
    frames: unique(frames),
  };
}

// Breadth-first over the page and its embedded frames. Media found closer to
// the requested page ranks first; within a page, explicit markup outranks
// URLs pulled out of scripts.
export async function scanPage(
  url: string,
  fetchPage: PageFetcher,
  { maxDepth = 2, maxPages = 8 }: PageScanOptions = {},
): Promise<PageScan> {
  const visited = new Set<string>();
  const media: MediaCandidate[] = [];
  let fetchedPages = 0;
  let title: string | null = null;
  let level: { url: string; referer: string | null }[] = [
    { url, referer: null },
  ];

  for (let depth = 0; depth <= maxDepth && level.length; depth++) {
    const next: typeof level = [];
    for (const page of level) {
      if (fetchedPages >= maxPages) break;
      if (visited.has(page.url)) continue;
      visited.add(page.url);
      fetchedPages++;
      let fetched: Awaited<ReturnType<PageFetcher>>;
      try {
        fetched = await fetchPage(page.url, page.referer);
      } catch {
        continue;
      }
      if (!fetched) continue;
      visited.add(fetched.url);
      const scan = scanHtml(fetched.html, fetched.url);
      if (depth === 0) title = scan.title;
      media.push(...scan.media);
      for (const frame of scan.frames) {
        next.push({ url: frame, referer: fetched.url });
      }
    }
    level = next;
  }

  return { title, media: uniqueBy(media, (candidate) => candidate.url) };
}

function rankMedia(media: MediaCandidate[]): MediaCandidate[] {
  return uniqueBy(
    [...media].sort(
      (a, b) =>
        SOURCE_RANK[a.source] - SOURCE_RANK[b.source] ||
        KIND_RANK[a.kind] - KIND_RANK[b.kind],
    ),
    (candidate) => candidate.url,
  );
}

function mediaKind(url: string, type?: string): MediaKind | null {
  const normalizedType = type?.toLowerCase() ?? "";
  if (normalizedType.includes("mpegurl")) return "hls";
  if (normalizedType.includes("dash")) return "dash";
  const extension = MEDIA_EXTENSION.exec(new URL(url).pathname)?.[1];
  if (extension) {
    const lower = extension.toLowerCase();
    if (lower === "m3u8") return "hls";
    if (lower === "mpd") return "dash";
    return "file";
  }
  return normalizedType.startsWith("video/") ? "file" : null;
}

function metaType(html: string): string | undefined {
  for (const tag of tags(html, "meta")) {
    const key = (tag.attrs.property ?? tag.attrs.name ?? "").toLowerCase();
    if (key === "og:video:type") return tag.attrs.content;
  }
  return undefined;
}

function resolveUrl(raw: string, base: string): string | null {
  const value = decodeEntities(raw.trim());
  if (!value) return null;
  try {
    const url = new URL(value, base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

interface Tag {
  attrs: Record<string, string>;
}

function* tags(html: string, names: string): Generator<Tag> {
  const pattern = new RegExp(`<(?:${names})\\b([^>]*)>`, "gi");
  for (const match of html.matchAll(pattern)) {
    yield { attrs: attributes(match[1] ?? "") };
  }
}

function attributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  for (const match of source.matchAll(pattern)) {
    const name = match[1]?.toLowerCase();
    if (!name || name in attrs) continue;
    attrs[name] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return attrs;
}

function* scriptBodies(html: string): Generator<string> {
  for (const match of html.matchAll(
    /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi,
  )) {
    if (match[1]) yield match[1];
  }
}

function* jsonLdNodes(html: string): Generator<Record<string, unknown>> {
  for (const match of html.matchAll(
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi,
  )) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(match[1] ?? "");
    } catch {
      continue;
    }
    yield* walkJson(parsed, 0);
  }
}

function* walkJson(
  value: unknown,
  depth: number,
): Generator<Record<string, unknown>> {
  if (depth > 8 || !value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) yield* walkJson(item, depth + 1);
    return;
  }
  const node = value as Record<string, unknown>;
  yield node;
  for (const child of Object.values(node)) yield* walkJson(child, depth + 1);
}

function pageTitle(html: string): string | null {
  for (const tag of tags(html, "meta")) {
    const key = (tag.attrs.property ?? tag.attrs.name ?? "").toLowerCase();
    if (key === "og:title" && tag.attrs.content?.trim()) {
      return decodeEntities(tag.attrs.content.trim());
    }
  }
  const title = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html)?.[1];
  const trimmed = title
    ? decodeEntities(title).replace(/\s+/g, " ").trim()
    : "";
  return trimmed || null;
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (entity, body: string) => {
      if (body[0] === "#") {
        const code =
          body[1]?.toLowerCase() === "x"
            ? Number.parseInt(body.slice(2), 16)
            : Number.parseInt(body.slice(1), 10);
        return Number.isFinite(code) && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : entity;
      }
      return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
    },
  );
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function uniqueBy<T>(values: T[], key: (value: T) => string): T[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const id = key(value);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
