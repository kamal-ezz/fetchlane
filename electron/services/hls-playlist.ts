import { createHash } from "node:crypto";

const MAX_HLS_SEGMENTS = 100_000;

export interface HlsByteRange {
  start: number;
  end: number;
}

export interface HlsKey {
  url: string;
  ivHex: string | null;
}

export interface HlsMap {
  url: string;
  byteRange: HlsByteRange | null;
  key: HlsKey | null;
}

export interface HlsSegment {
  index: number;
  sequence: number;
  duration: number;
  url: string;
  byteRange: HlsByteRange | null;
  key: HlsKey | null;
  map: HlsMap | null;
}

export interface HlsMasterPlaylist {
  kind: "master";
  selectedUrl: string;
}

export interface HlsMediaPlaylist {
  kind: "media";
  url: string;
  segments: HlsSegment[];
}

export type ParsedHlsPlaylist = HlsMasterPlaylist | HlsMediaPlaylist;

export function parseHlsPlaylist(
  text: string,
  playlistUrl: string,
): ParsedHlsPlaylist {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines[0] !== "#EXTM3U") throw new Error("Invalid HLS playlist header.");
  rejectUnsupportedTags(lines);
  const variants = parseVariants(lines, playlistUrl);
  if (variants.length) {
    if (lines.some((line) => line.startsWith("#EXTINF:"))) {
      throw new Error("Mixed HLS master and media playlists are unsupported.");
    }
    const selected = variants.sort(
      (left, right) => right.bandwidth - left.bandwidth,
    )[0];
    if (selected.audioGroup && hasExternalAudio(lines, selected.audioGroup)) {
      throw new Error(
        "HLS variants with separate audio playlists require yt-dlp.",
      );
    }
    return { kind: "master", selectedUrl: selected.url };
  }
  return parseMediaPlaylist(lines, playlistUrl);
}

function parseMediaPlaylist(
  lines: readonly string[],
  playlistUrl: string,
): HlsMediaPlaylist {
  const segments: HlsSegment[] = [];
  let mediaSequence = 0;
  let hasMediaSequence = false;
  let playlistType: string | null = null;
  let ended = false;
  let pendingDuration: number | null = null;
  let pendingRange: string | null = null;
  let currentKey: HlsKey | null = null;
  let currentMap: HlsMap | null = null;
  let previousRange: { url: string; end: number } | null = null;

  for (const line of lines.slice(1)) {
    if (line === "#EXT-X-ENDLIST") {
      if (ended) throw new Error("Duplicate HLS end marker.");
      ended = true;
      continue;
    }
    if (line.startsWith("#EXT-X-MEDIA-SEQUENCE:")) {
      if (hasMediaSequence || segments.length) {
        throw new Error("Invalid HLS media sequence placement.");
      }
      mediaSequence = parseInteger(tagValue(line), "media sequence");
      hasMediaSequence = true;
      continue;
    }
    if (line.startsWith("#EXT-X-PLAYLIST-TYPE:")) {
      if (playlistType !== null) {
        throw new Error("Duplicate HLS playlist type.");
      }
      playlistType = tagValue(line).toUpperCase();
      continue;
    }
    if (line.startsWith("#EXT-X-KEY:")) {
      currentKey = parseKey(tagValue(line), playlistUrl);
      continue;
    }
    if (line.startsWith("#EXT-X-MAP:")) {
      currentMap = parseMap(tagValue(line), playlistUrl, currentKey);
      continue;
    }
    if (line.startsWith("#EXT-X-BYTERANGE:")) {
      if (pendingRange) throw new Error("Duplicate HLS byte range.");
      pendingRange = tagValue(line);
      continue;
    }
    if (line.startsWith("#EXTINF:")) {
      if (pendingDuration !== null) throw new Error("Missing HLS segment URI.");
      const durationText = tagValue(line).split(",", 1)[0];
      const duration = Number(durationText);
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new Error("Invalid HLS segment duration.");
      }
      pendingDuration = duration;
      continue;
    }
    if (line.startsWith("#")) continue;
    if (ended) throw new Error("The HLS playlist continues after ENDLIST.");
    if (pendingDuration === null) {
      throw new Error("HLS segment URI is missing EXTINF metadata.");
    }
    const url = resolveUri(line, playlistUrl);
    const byteRange: HlsByteRange | null = pendingRange
      ? parseMediaByteRange(pendingRange, url, previousRange)
      : null;
    previousRange = byteRange ? { url, end: byteRange.end } : null;
    const index = segments.length;
    if (index >= MAX_HLS_SEGMENTS) {
      throw new Error("The HLS playlist contains too many segments.");
    }
    segments.push({
      index,
      sequence: mediaSequence + index,
      duration: pendingDuration,
      url,
      byteRange,
      key: currentKey,
      map: currentMap,
    });
    pendingDuration = null;
    pendingRange = null;
  }

  if (pendingDuration !== null || pendingRange !== null) {
    throw new Error("The HLS playlist ends before a segment URI.");
  }
  if (!ended || playlistType === "EVENT") {
    throw new Error("Live and event HLS playlists require yt-dlp.");
  }
  if (playlistType && playlistType !== "VOD") {
    throw new Error("Unsupported HLS playlist type.");
  }
  if (!segments.length) throw new Error("The HLS playlist has no segments.");
  return { kind: "media", url: playlistUrl, segments };
}

function parseVariants(
  lines: readonly string[],
  playlistUrl: string,
): Array<{ url: string; bandwidth: number; audioGroup: string | null }> {
  const variants: Array<{
    url: string;
    bandwidth: number;
    audioGroup: string | null;
  }> = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;
    const attributes = parseAttributes(tagValue(line));
    const uri = lines[index + 1];
    if (!uri || uri.startsWith("#")) {
      throw new Error("HLS variant is missing its URI.");
    }
    const bandwidth = parsePositiveInteger(
      attributes.BANDWIDTH ?? "",
      "variant bandwidth",
    );
    const averageBandwidth = attributes["AVERAGE-BANDWIDTH"]
      ? parsePositiveInteger(
          attributes["AVERAGE-BANDWIDTH"],
          "average variant bandwidth",
        )
      : null;
    variants.push({
      url: resolveUri(uri, playlistUrl),
      bandwidth: averageBandwidth ?? bandwidth,
      audioGroup: attributes.AUDIO ?? null,
    });
    index++;
  }
  return variants;
}

function hasExternalAudio(lines: readonly string[], groupId: string): boolean {
  for (const line of lines) {
    if (!line.startsWith("#EXT-X-MEDIA:")) continue;
    const attributes = parseAttributes(tagValue(line));
    if (
      attributes.TYPE === "AUDIO" &&
      attributes["GROUP-ID"] === groupId &&
      attributes.URI
    ) {
      return true;
    }
  }
  return false;
}

function parseKey(value: string, playlistUrl: string): HlsKey | null {
  const attributes = parseAttributes(value);
  const method = attributes.METHOD;
  if (method === "NONE") return null;
  if (method !== "AES-128") {
    throw new Error("This HLS encryption method requires yt-dlp.");
  }
  if (attributes.KEYFORMAT && attributes.KEYFORMAT !== "identity") {
    throw new Error("This HLS key format requires yt-dlp.");
  }
  if (!attributes.URI) throw new Error("HLS AES-128 key URI is missing.");
  return {
    url: resolveUri(attributes.URI, playlistUrl),
    ivHex: attributes.IV ? parseIv(attributes.IV) : null,
  };
}

function parseMap(
  value: string,
  playlistUrl: string,
  key: HlsKey | null,
): HlsMap {
  const attributes = parseAttributes(value);
  if (!attributes.URI) throw new Error("HLS initialization URI is missing.");
  if (key && !key.ivHex) {
    throw new Error("Encrypted HLS initialization sections require an IV.");
  }
  return {
    url: resolveUri(attributes.URI, playlistUrl),
    byteRange: attributes.BYTERANGE
      ? parseExplicitByteRange(attributes.BYTERANGE)
      : null,
    key,
  };
}

function parseMediaByteRange(
  value: string,
  url: string,
  previous: { url: string; end: number } | null,
): HlsByteRange {
  const match = /^(\d+)(?:@(\d+))?$/.exec(value);
  if (!match) throw new Error("Invalid HLS byte range.");
  const [, lengthText, offsetText] = match;
  const length = parsePositiveInteger(lengthText, "byte-range length");
  const start = offsetText
    ? parseInteger(offsetText, "byte-range offset")
    : previous?.url === url
      ? previous.end + 1
      : null;
  if (start === null) throw new Error("HLS byte-range offset is ambiguous.");
  return checkedRange(start, length);
}

function parseExplicitByteRange(value: string): HlsByteRange {
  const match = /^(\d+)@(\d+)$/.exec(value);
  if (!match) {
    throw new Error("HLS initialization byte ranges require an offset.");
  }
  const [, lengthText, offsetText] = match;
  return checkedRange(
    parseInteger(offsetText, "byte-range offset"),
    parsePositiveInteger(lengthText, "byte-range length"),
  );
}

function checkedRange(start: number, length: number): HlsByteRange {
  const end = start + length - 1;
  if (!Number.isSafeInteger(end))
    throw new Error("HLS byte range is too large.");
  return { start, end };
}

function parseAttributes(value: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  let cursor = 0;
  while (cursor < value.length) {
    const equals = value.indexOf("=", cursor);
    if (equals <= cursor) throw new Error("Invalid HLS attribute list.");
    const name = value.slice(cursor, equals).trim().toUpperCase();
    if (!/^[A-Z0-9-]+$/.test(name) || attributes[name] !== undefined) {
      throw new Error("Invalid HLS attribute name.");
    }
    cursor = equals + 1;
    let attributeValue: string;
    if (value[cursor] === '"') {
      const closingQuote = value.indexOf('"', cursor + 1);
      if (closingQuote < 0) throw new Error("Unterminated HLS quoted string.");
      attributeValue = value.slice(cursor + 1, closingQuote);
      cursor = closingQuote + 1;
    } else {
      const comma = value.indexOf(",", cursor);
      const end = comma < 0 ? value.length : comma;
      attributeValue = value.slice(cursor, end).trim();
      cursor = end;
    }
    if (!attributeValue) throw new Error("Empty HLS attribute value.");
    attributes[name] = attributeValue;
    if (cursor < value.length) {
      if (value[cursor] !== ",")
        throw new Error("Invalid HLS attribute separator.");
      cursor++;
    }
  }
  return attributes;
}

function rejectUnsupportedTags(lines: readonly string[]): void {
  const unsupported = [
    "#EXT-X-DEFINE:",
    "#EXT-X-GAP",
    "#EXT-X-I-FRAMES-ONLY",
    "#EXT-X-PART:",
    "#EXT-X-PRELOAD-HINT:",
    "#EXT-X-RENDITION-REPORT:",
    "#EXT-X-SERVER-CONTROL:",
    "#EXT-X-SESSION-KEY:",
    "#EXT-X-SKIP:",
  ];
  if (lines.some((line) => unsupported.some((tag) => line.startsWith(tag)))) {
    throw new Error("This HLS playlist uses features that require yt-dlp.");
  }
}

function parseIv(value: string): string {
  const match = /^0x([0-9a-f]{1,32})$/i.exec(value);
  if (!match) throw new Error("Invalid HLS AES-128 IV.");
  return match[1].padStart(32, "0").toLowerCase();
}

function parsePositiveInteger(value: string, label: string): number {
  const parsed = parseInteger(value, label);
  if (parsed < 1) throw new Error(`Invalid HLS ${label}.`);
  return parsed;
}

function parseInteger(value: string, label: string): number {
  if (!/^\d+$/.test(value)) throw new Error(`Invalid HLS ${label}.`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new Error(`Invalid HLS ${label}.`);
  return parsed;
}

// Identifies the bytes a checkpoint holds, so a resumed download can tell a
// genuinely changed playlist from one that only restamps a session token.
export function hlsPlaylistFingerprint(playlist: HlsMediaPlaylist): string {
  const digest = createHash("sha256").update(playlist.url);
  for (const segment of playlist.segments) {
    digest.update("\0").update(String(segment.sequence));
    digest.update("\0").update(segment.url);
    digest.update("\0").update(byteRangeKey(segment.byteRange));
    digest.update("\0").update(segment.map ? segment.map.url : "");
    digest.update("\0").update(byteRangeKey(segment.map?.byteRange ?? null));
  }
  return digest.digest("hex");
}

function byteRangeKey(byteRange: HlsByteRange | null): string {
  return byteRange ? `${byteRange.start}-${byteRange.end}` : "";
}

function resolveUri(value: string, baseUrl: string): string {
  try {
    const resolved = new URL(value, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      throw new Error("unsupported protocol");
    }
    resolved.hash = "";
    return resolved.toString();
  } catch {
    throw new Error("Invalid HLS resource URI.");
  }
}

function tagValue(line: string): string {
  return line.slice(line.indexOf(":") + 1).trim();
}
