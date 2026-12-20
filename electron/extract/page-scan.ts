// A static, browser-free scan for media a page references directly: <video>
// and <source> elements, Open Graph and JSON-LD video metadata, and stream
// URLs written into inline scripts. Embedded players are followed through
// their <iframe> so the stream can be requested with the Referer its host
// expects. Nothing is executed, so pages that assemble the stream URL at
// runtime are out of reach by design.

type MediaKind = "hls" | "dash" | "file";
type MediaSource = "video-tag" | "meta" | "json-ld" | "script";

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
  signal?: AbortSignal,
) => Promise<{ html: string; url: string } | null>;

export interface PageScanOptions {
  signal?: AbortSignal;
  maxDepth?: number;
  maxPages?: number;
}

const MEDIA_EXTENSION = /\.(m3u8|mpd|mp4|m4v|webm|mov)$/i;
// Media URLs in script text are whole tokens between these characters.
const SCRIPT_TOKEN_SEPARATOR = /["'\s<>\\`]+/;
// What follows a token's first "//" in a media URL: something, a media
// extension, then the end of the token or a query string.
const MEDIA_URL_REST = /^.+?\.(?:m3u8|mpd|mp4|m4v|webm|mov)(?:\?.*)?$/is;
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
    if (kind && !AD_SIZE_IN_URL.test(decodedForMatching(url))) {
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
  const sources = [...scriptBodies(html)].flatMap((script) => {
    const text = script.replace(/\\\//g, "/");
    return [text, ...unpackScripts(text)];
  });
  for (const source of sources) {
    for (const url of scriptMediaUrls(source)) addMedia(url, "script");
  }

  return {
    title: pageTitle(html),
    media: rankMedia(media),
    frames: unique(frames),
  };
}

// Media URLs written out in script text, scheme-relative or http(s).
// Splitting into tokens first keeps this linear: a pattern that searched
// the text itself would rescan a long token from every "//" inside it.
function* scriptMediaUrls(source: string): Generator<string> {
  for (const token of source.split(SCRIPT_TOKEN_SEPARATOR)) {
    const slashes = token.indexOf("//");
    if (slashes < 0 || !MEDIA_URL_REST.test(token.slice(slashes + 2))) continue;
    const scheme = /https?:$/i.exec(token.slice(0, slashes));
    yield token.slice(scheme ? scheme.index : slashes);
  }
}

// Read the literal arguments of the base-36 Packer wrapper. The wrapper
// body and decoded JavaScript are both treated as text.
function* unpackScripts(script: string): Generator<string> {
  const wrapper =
    /eval\(function\(p,a,c,k,e,[dr]\)\{[^\r\n]{1,2048}?\}\(\s*'((?:\\.|[^'\\]){1,65536})'\s*,\s*36\s*,\s*(\d{1,4})\s*,\s*'((?:\\.|[^'\\]){0,65536})'\.split\('\|'\)/g;
  let encodedRemaining = 4 * 65536;
  let decodedRemaining = 4 * 65536;
  for (const packed of script.matchAll(wrapper)) {
    encodedRemaining -= packed[0].length;
    if (encodedRemaining < 0 || decodedRemaining <= 0) return;
    const decoded = decodePackedScript(
      packed,
      Math.min(65536, decodedRemaining),
    );
    if (decoded !== null) {
      decodedRemaining -= decoded.length;
      yield decoded;
    }
  }
}

function decodePackedScript(
  packed: RegExpMatchArray,
  limit: number,
): string | null {
  const count = Number(packed[2]);
  const words = packed[3]!.split("|");
  if (count !== words.length) return null;

  const payload = packed[1]!.replace(/\\(['\\])/g, "$1");
  let length = payload.length;
  const decoded = payload.replace(/\b[0-9a-z]+\b/g, (token) => {
    const index = Number.parseInt(token, 36);
    if (index >= count || index.toString(36) !== token) return token;
    const word = words[index];
    if (!word || length > limit) return token;
    length += word.length - token.length;
    return word;
  });
  return length <= limit ? decoded : null;
}

// Breadth-first over the page and its embedded frames. Media found closer to
// the requested page ranks first; within a page, explicit markup outranks
// URLs pulled out of scripts.
export async function scanPage(
  url: string,
  fetchPage: PageFetcher,
  { maxDepth = 2, maxPages = 8, signal }: PageScanOptions = {},
): Promise<PageScan> {
  const visited = new Set<string>();
  const media: MediaCandidate[] = [];
  let fetchedPages = 0;
  let title: string | null = null;
  // Breadth first: the queue grows while it is walked, one depth at a time.
  const queue: QueuedPage[] = [{ url, referer: null, depth: 0 }];
  for (const page of queue) {
    if (page.depth > maxDepth || fetchedPages >= maxPages) break;
    if (visited.has(page.url)) continue;
    visited.add(page.url);
    fetchedPages++;
    signal?.throwIfAborted();
    const fetched = await fetchQuietly(fetchPage, page, signal);
    signal?.throwIfAborted();
    if (!fetched) continue;
    visited.add(fetched.url);
    const scan = scanHtml(fetched.html, fetched.url);
    if (page.depth === 0) title = scan.title;
    media.push(...scan.media);
    const depth = page.depth + 1;
    const referer = fetched.url;
    queue.push(...scan.frames.map((frame) => ({ url: frame, referer, depth })));
  }

  return { title, media: uniqueBy(media, (candidate) => candidate.url) };
}

interface QueuedPage {
  url: string;
  referer: string | null;
  depth: number;
}

// A page that cannot be fetched is skipped like one that is empty.
async function fetchQuietly(
  fetchPage: PageFetcher,
  page: QueuedPage,
  signal?: AbortSignal,
): ReturnType<PageFetcher> {
  try {
    return await (signal
      ? fetchPage(page.url, page.referer, signal)
      : fetchPage(page.url, page.referer));
  } catch {
    return null;
  }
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

// The scanners below find each opening tag with a fixed pattern and then
// look ahead with indexOf, instead of one pattern that searches on to the
// end of the page from every tag: on a hostile or broken page that never
// closes a tag, that search made scanning quadratic in the page size.

function* tags(html: string, names: string): Generator<Tag> {
  const opening = new RegExp(`<(?:${names})\\b`, "gi");
  let consumed = 0;
  for (const match of html.matchAll(opening)) {
    // A tag name inside an earlier tag's attributes is not a tag.
    if (match.index < consumed) continue;
    const attrsStart = match.index + match[0].length;
    const end = html.indexOf(">", attrsStart);
    // With no ">" left, no later tag can be complete either.
    if (end < 0) return;
    consumed = end + 1;
    yield { attrs: attributes(html.slice(attrsStart, end)) };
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

interface ScriptElement {
  attrs: string;
  body: string;
}

function* scriptElements(html: string): Generator<ScriptElement> {
  const opening = /<script\b/gi;
  const closing = /<\/script\s*>/gi;
  let from = 0;
  for (;;) {
    opening.lastIndex = from;
    const start = opening.exec(html);
    if (!start) return;
    const attrsStart = start.index + start[0].length;
    const tagEnd = html.indexOf(">", attrsStart);
    if (tagEnd < 0) return;
    closing.lastIndex = tagEnd + 1;
    const end = closing.exec(html);
    // A script that never closes leaves none after it closed either.
    if (!end) return;
    yield {
      attrs: html.slice(attrsStart, tagEnd),
      body: html.slice(tagEnd + 1, end.index),
    };
    from = end.index + end[0].length;
  }
}

function* scriptBodies(html: string): Generator<string> {
  for (const { body } of scriptElements(html)) if (body) yield body;
}

const JSON_LD_TYPE = /type\s*=\s*["']application\/ld\+json["']/i;

function* jsonLdNodes(html: string): Generator<Record<string, unknown>> {
  for (const script of scriptElements(html)) {
    if (!JSON_LD_TYPE.test(script.attrs)) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(script.body);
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

// Pages carry malformed escapes like "%zz"; those are matched as written
// rather than failing the whole scan.
function decodedForMatching(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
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
