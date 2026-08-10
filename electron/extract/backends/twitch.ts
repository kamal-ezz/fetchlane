import { probeFetch } from "../http";
import {
  ExtractionFailure,
  type ExtractionBackendModule,
  type ExtractionContext,
  type ExtractionResult,
  type ResolvedMediaSource,
} from "../types";
import {
  asRecord,
  compactTitle,
  httpUrl,
  nativeMediaResult,
  numberValue,
  readJsonValue,
  records,
  stringValue,
  unsupportedFailure,
} from "./native-media";

const CLIENT_ID = "ue6666qo983tsx6so1t0vnawi233wa";
const CLIP_QUERY_HASH =
  "0a02bb974443b576f5579aab0fef1d4b7f44e58a8a256f0c5adfead0db70640f";
type ProbeFetcher = typeof probeFetch;
type TwitchReference =
  | { kind: "live"; id: string }
  | { kind: "vod"; id: string }
  | { kind: "clip"; id: string };

export class TwitchProbeBackend implements ExtractionBackendModule {
  readonly id = "twitch" as const;
  constructor(private readonly fetcher: ProbeFetcher = probeFetch) {}

  canHandle(url: URL): boolean {
    return twitchReference(url) !== null;
  }

  async probe(url: string, _ctx: ExtractionContext): Promise<ExtractionResult> {
    const reference = twitchReference(new URL(url));
    if (!reference)
      throw new Error("Twitch extractor received an unsupported URL.");
    return reference.kind === "clip"
      ? this.probeClip(url, reference.id)
      : this.probeVideo(url, reference);
  }

  private async probeVideo(
    url: string,
    reference: Exclude<TwitchReference, { kind: "clip" }>,
  ): Promise<ExtractionResult> {
    const isLive = reference.kind === "live";
    const variable = isLive ? "login" : "id";
    const mediaField = isLive
      ? `user(login: $login) { displayName broadcastSettings { title } stream { id type previewImageURL(width: 1280, height: 720) } }`
      : `video(id: $id) { id title lengthSeconds previewThumbnailURL owner { displayName login } }`;
    const tokenField = isLive
      ? "streamPlaybackAccessToken(channelName: $login"
      : "videoPlaybackAccessToken(id: $id";
    const variableType = isLive ? "String!" : "ID!";
    const query = `query Fetchlane($${variable}: ${variableType}) { ${mediaField} ${tokenField}, params: { platform: "web", playerBackend: "mediaplayer", playerType: "site" }) { value signature } }`;
    const root = await this.gql({
      query,
      variables: { [variable]: reference.id },
    });
    const data = asRecord(asRecord(root)?.data);
    const media = asRecord(isLive ? data?.user : data?.video);
    const stream = isLive ? asRecord(media?.stream) : media;
    const token = asRecord(
      data?.[isLive ? "streamPlaybackAccessToken" : "videoPlaybackAccessToken"],
    );
    if (!media || !stream)
      throw unsupportedFailure(
        "twitch",
        isLive
          ? "This Twitch channel is not currently live."
          : "This Twitch VOD is unavailable.",
      );
    const playlist = twitchPlaylist(reference, token);
    if (!playlist)
      throw unsupportedFailure(
        "twitch",
        "Twitch did not return a playback token.",
      );
    const owner = asRecord(media.owner);
    const settings = asRecord(media.broadcastSettings);
    return nativeMediaResult({
      backend: "twitch",
      requestedUrl: url,
      title: compactTitle(
        isLive
          ? (stringValue(settings?.title) ?? stringValue(media.displayName))
          : stringValue(media.title),
        `Twitch ${isLive ? "stream" : "VOD"} #${reference.id}`,
      ),
      uploader: isLive
        ? stringValue(media.displayName)
        : stringValue(owner?.displayName),
      duration: isLive ? null : numberValue(media.lengthSeconds),
      thumbnail: httpUrl(
        isLive ? stream.previewImageURL : media.previewThumbnailURL,
      ),
      sources: [
        {
          url: playlist,
          kind: "hls",
          formatId: isLive ? "live-hls" : "vod-hls",
          resolution: isLive ? "Live HLS" : "HLS",
        },
      ],
    });
  }

  private async probeClip(
    url: string,
    slug: string,
  ): Promise<ExtractionResult> {
    const root = await this.gql([
      {
        operationName: "ShareClipRenderStatus",
        variables: { slug },
        extensions: {
          persistedQuery: { version: 1, sha256Hash: CLIP_QUERY_HASH },
        },
      },
    ]);
    const first = Array.isArray(root) ? asRecord(root[0]) : null;
    const clip = asRecord(asRecord(first?.data)?.clip);
    if (!clip)
      throw unsupportedFailure(
        "twitch",
        "This Twitch clip is no longer available.",
      );
    const token = asRecord(clip.playbackAccessToken);
    const sources = clipSources(clip, token);
    if (!sources.length)
      throw unsupportedFailure(
        "twitch",
        "Twitch returned no playable clip streams.",
      );
    const broadcaster = asRecord(clip.broadcaster);
    const curator = asRecord(clip.curator);
    const firstAsset = records(clip.assets)[0];
    return nativeMediaResult({
      backend: "twitch",
      requestedUrl: url,
      title: compactTitle(stringValue(clip.title), `Twitch clip #${slug}`),
      uploader:
        stringValue(curator?.displayName) ??
        stringValue(broadcaster?.displayName),
      duration: numberValue(clip.durationSeconds),
      thumbnail: httpUrl(firstAsset?.thumbnailURL),
      sources,
    });
  }

  private async gql(body: unknown): Promise<unknown> {
    const response = await this.fetcher("https://gql.twitch.tv/gql", {
      method: "POST",
      headers: {
        "Client-ID": CLIENT_ID,
        "Content-Type": "text/plain;charset=UTF-8",
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw classifyFailure(response.status);
    return readJsonValue(response, "Twitch");
  }
}

function twitchReference(url: URL): TwitchReference | null {
  const host = url.hostname.toLowerCase().replace(/^(?:www|go|m)\./, "");
  if (host === "clips.twitch.tv") {
    const id =
      url.searchParams.get("clip") ??
      url.pathname.split("/").filter(Boolean).at(-1);
    return id ? { kind: "clip", id } : null;
  }
  if (host !== "twitch.tv" && host !== "player.twitch.tv") return null;
  const vod = /^\/videos\/(\d+)/i.exec(url.pathname)?.[1];
  if (vod) return { kind: "vod", id: vod };
  const clip = /^\/(?:[^/]+\/)?clip\/([^/?#]+)/i.exec(url.pathname)?.[1];
  if (clip) return { kind: "clip", id: clip };
  const channel =
    host === "player.twitch.tv"
      ? url.searchParams.get("channel")
      : /^\/([^/?#]+)\/?$/.exec(url.pathname)?.[1];
  return channel ? { kind: "live", id: channel.toLowerCase() } : null;
}

function twitchPlaylist(
  reference: Exclude<TwitchReference, { kind: "clip" }>,
  token: Record<string, unknown> | null,
): string | null {
  const value = stringValue(token?.value);
  const signature = stringValue(token?.signature);
  if (!value || !signature) return null;
  const path =
    reference.kind === "live"
      ? `api/channel/hls/${reference.id}.m3u8`
      : `vod/${reference.id}.m3u8`;
  const url = new URL(`https://usher.ttvnw.net/${path}`);
  url.searchParams.set("allow_source", "true");
  url.searchParams.set("allow_audio_only", "true");
  url.searchParams.set("allow_spectre", "true");
  url.searchParams.set("platform", "web");
  url.searchParams.set("player", "twitchweb");
  url.searchParams.set("supported_codecs", "av1,h265,h264");
  url.searchParams.set("playlist_include_framerate", "true");
  url.searchParams.set("sig", signature);
  url.searchParams.set("token", value);
  return url.toString();
}

function clipSources(
  clip: Record<string, unknown>,
  token: Record<string, unknown> | null,
): ResolvedMediaSource[] {
  const signature = stringValue(token?.signature);
  const value = stringValue(token?.value);
  if (!signature || !value) return [];
  return records(clip.assets).flatMap((asset, assetIndex) =>
    records(asset.videoQualities).flatMap((quality, index) => {
      const source = httpUrl(quality.sourceURL);
      if (!source) return [];
      const resolved = new URL(source);
      resolved.searchParams.set("sig", signature);
      resolved.searchParams.set("token", value);
      const height = stringValue(quality.quality);
      return [
        {
          url: resolved.toString(),
          kind: "direct" as const,
          formatId: `${assetIndex === 0 ? "landscape" : "portrait"}-${height ?? index + 1}`,
          resolution: height ? `${height}p` : undefined,
          fps: numberValue(quality.frameRate) ?? undefined,
        },
      ];
    }),
  );
}

function classifyFailure(status: number): ExtractionFailure {
  return new ExtractionFailure(`Twitch returned HTTP ${status}.`, {
    kind:
      status === 401 || status === 403
        ? "auth"
        : status === 429
          ? "blocked"
          : "unsupported",
    reason:
      "Twitch may require an authenticated browser session, or this media is unavailable.",
    backend: "twitch",
  });
}
