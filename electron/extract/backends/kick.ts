import { probeFetch } from "../http";
import {
  ExtractionFailure,
  type ExtractionBackendModule,
  type ExtractionContext,
  type ExtractionResult,
} from "../types";
import {
  asRecord,
  compactTitle,
  httpUrl,
  nativeMediaResult,
  numberValue,
  readJson,
  stringValue,
  unsupportedFailure,
} from "./native-media";

type ProbeFetcher = typeof probeFetch;
type KickReference =
  | { kind: "live"; id: string }
  | { kind: "vod"; id: string }
  | { kind: "clip"; id: string };

export class KickProbeBackend implements ExtractionBackendModule {
  readonly id = "kick" as const;
  constructor(private readonly fetcher: ProbeFetcher = probeFetch) {}

  canHandle(url: URL): boolean {
    return kickReference(url) !== null;
  }

  async probe(url: string, _ctx: ExtractionContext): Promise<ExtractionResult> {
    const reference = kickReference(new URL(url));
    if (!reference)
      throw new Error("Kick extractor received an unsupported URL.");
    const path =
      reference.kind === "live"
        ? `v2/channels/${reference.id}`
        : reference.kind === "vod"
          ? `v1/video/${reference.id}`
          : `v2/clips/${reference.id}/play`;
    const response = await this.fetcher(`https://kick.com/api/${path}`, {
      headers: { "User-Agent": "Mozilla/5.0 Fetchlane/1.0" },
    });
    if (!response.ok) throw classifyFailure(response.status);
    const root = await readJson(response, "Kick");
    return reference.kind === "live"
      ? liveResult(url, reference.id, root)
      : reference.kind === "vod"
        ? vodResult(url, reference.id, root)
        : clipResult(url, reference.id, root);
  }
}

function kickReference(url: URL): KickReference | null {
  if (url.hostname.toLowerCase().replace(/^www\./, "") !== "kick.com")
    return null;
  const vod =
    /^\/[\w-]+\/videos\/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\/?$/i.exec(
      url.pathname,
    );
  if (vod) return { kind: "vod", id: vod[1] };
  const clip =
    /^\/[\w-]+\/clips\/(clip_[\w-]+)\/?$/i.exec(url.pathname)?.[1] ??
    url.searchParams.get("clip");
  if (clip?.startsWith("clip_")) return { kind: "clip", id: clip };
  const channel = /^\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
  return channel &&
    !new Set(["video", "categories", "search", "auth"]).has(channel)
    ? { kind: "live", id: channel }
    : null;
}

function liveResult(
  url: string,
  channel: string,
  root: Record<string, unknown>,
): ExtractionResult {
  const live = asRecord(root.livestream);
  const source = httpUrl(root.playback_url);
  if (!live || !source)
    throw unsupportedFailure(
      "kick",
      "This Kick channel is not currently live.",
    );
  const thumbnail = asRecord(live.thumbnail);
  const user = asRecord(root.user);
  return nativeMediaResult({
    backend: "kick",
    requestedUrl: url,
    title: compactTitle(stringValue(live.session_title), `${channel} live`),
    uploader: stringValue(root.name) ?? stringValue(user?.username) ?? channel,
    thumbnail: httpUrl(thumbnail?.url),
    sources: [
      {
        url: source,
        kind: "hls",
        formatId: "live-hls",
        resolution: "Live HLS",
      },
    ],
  });
}

function vodResult(
  url: string,
  id: string,
  root: Record<string, unknown>,
): ExtractionResult {
  const live = asRecord(root.livestream);
  const channel = asRecord(live?.channel);
  const user = asRecord(channel?.user);
  const source = httpUrl(root.source);
  if (!source)
    throw unsupportedFailure("kick", "Kick returned no playable VOD stream.");
  return nativeMediaResult({
    backend: "kick",
    requestedUrl: url,
    title: compactTitle(
      stringValue(live?.session_title) ?? stringValue(live?.slug),
      `Kick VOD #${id}`,
    ),
    uploader: stringValue(user?.username),
    duration:
      numberValue(live?.duration) !== null
        ? (numberValue(live?.duration) as number) / 1000
        : null,
    thumbnail: httpUrl(live?.thumbnail),
    sources: [
      { url: source, kind: "hls", formatId: "vod-hls", resolution: "HLS" },
    ],
  });
}

function clipResult(
  url: string,
  id: string,
  root: Record<string, unknown>,
): ExtractionResult {
  const clip = asRecord(root.clip);
  const source = httpUrl(clip?.clip_url);
  if (!clip || !source)
    throw unsupportedFailure("kick", "Kick returned no playable clip stream.");
  const creator = asRecord(clip.creator);
  return nativeMediaResult({
    backend: "kick",
    requestedUrl: url,
    title: compactTitle(stringValue(clip.title), `Kick clip #${id}`),
    uploader: stringValue(creator?.username),
    duration: numberValue(clip.duration),
    thumbnail: httpUrl(clip.thumbnail_url),
    sources: [
      {
        url: source,
        kind: new URL(source).pathname.endsWith(".m3u8") ? "hls" : "direct",
        formatId: "clip",
      },
    ],
  });
}

function classifyFailure(status: number): ExtractionFailure {
  return new ExtractionFailure(`Kick returned HTTP ${status}.`, {
    kind:
      status === 401 || status === 403
        ? "auth"
        : status === 429
          ? "blocked"
          : "unsupported",
    reason: "Kick may require a browser session, or this media is unavailable.",
    backend: "kick",
  });
}
