import type { ProbeEntry, ProbeResult } from "../../services/ytdlp";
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
  firstApiErrorMessage,
  httpUrl,
  nativeMediaResult,
  numberValue,
  readJson,
  records,
  stringValue,
} from "./native-media";

type ProbeFetcher = typeof probeFetch;
const PLAYLIST_PAGE_SIZE = 100;
const MAX_PLAYLIST_PAGES = 100;

export class DailymotionProbeBackend implements ExtractionBackendModule {
  readonly id = "dailymotion" as const;
  private accessToken: string | null = null;

  constructor(private readonly fetcher: ProbeFetcher = probeFetch) {}

  canHandle(url: URL): boolean {
    return (
      dailymotionVideoId(url) !== null || dailymotionPlaylistId(url) !== null
    );
  }

  async probe(url: string, _ctx: ExtractionContext): Promise<ExtractionResult> {
    const playlistId = dailymotionPlaylistId(new URL(url));
    if (playlistId) return this.probePlaylist(url, playlistId);
    const id = dailymotionVideoId(new URL(url));
    if (!id)
      throw new Error("Dailymotion extractor received an unsupported URL.");
    const endpoint = new URL(
      `https://www.dailymotion.com/player/metadata/video/${id}`,
    );
    endpoint.searchParams.set("app", "com.dailymotion.neon");
    const response = await this.fetcher(endpoint.toString(), {
      headers: { "User-Agent": "Fetchlane/1.0 (+dailymotion-probe)" },
    });
    if (!response.ok) throw classifyFailure(response.status);
    const metadata = await readJson(response, "Dailymotion");
    const apiError = asRecord(metadata.error);
    if (apiError) {
      const message =
        stringValue(apiError.title) ??
        stringValue(apiError.raw_message) ??
        "Dailymotion denied access to this video.";
      throw new ExtractionFailure(message, {
        kind:
          stringValue(apiError.code) === "DM007" ? "blocked" : "unsupported",
        reason: message,
        backend: "dailymotion",
      });
    }
    const sources = extractSources(metadata.qualities);
    if (!sources.length) {
      throw new ExtractionFailure("Dailymotion returned no playable streams.", {
        kind: "unsupported",
        reason: "The video may be private, deleted, or DRM-protected.",
        backend: "dailymotion",
      });
    }
    const owner = asRecord(metadata.owner);
    const posters = asRecord(metadata.posters) ?? asRecord(metadata.thumbnails);
    return nativeMediaResult({
      backend: "dailymotion",
      requestedUrl: url,
      title: compactTitle(
        stringValue(metadata.title),
        `Dailymotion video #${id}`,
      ),
      uploader:
        stringValue(owner?.screenname) ?? stringValue(metadata.screenname),
      duration: numberValue(metadata.duration),
      thumbnail: bestThumbnail(posters),
      sources,
    });
  }

  private async probePlaylist(
    requestedUrl: string,
    playlistId: string,
  ): Promise<ExtractionResult> {
    const token = await this.getAccessToken();
    const entries: ProbeEntry[] = [];
    for (let page = 1; page <= MAX_PLAYLIST_PAGES; page++) {
      const query = `query { collection(xid: "${playlistId}") { videos(allowExplicit: true, first: ${PLAYLIST_PAGE_SIZE}, page: ${page}) { edges { node { xid url } } } } }`;
      const response = await this.fetcher(
        "https://graphql.api.dailymotion.com/",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ query }),
        },
      );
      if (!response.ok) throw classifyFailure(response.status);
      const root = await readJson(response, "Dailymotion");
      const collection = asRecord(asRecord(root.data)?.collection);
      if (!collection) {
        throw new ExtractionFailure("Dailymotion playlist is unavailable.", {
          kind: "unsupported",
          reason:
            firstApiErrorMessage(root) ??
            "The playlist may be private or deleted.",
          backend: "dailymotion",
        });
      }
      const edges = records(asRecord(collection.videos)?.edges);
      for (const edge of edges) {
        const node = asRecord(edge.node);
        const entryUrl = httpUrl(node?.url);
        if (!entryUrl) continue;
        entries.push({
          url: entryUrl,
          title: null,
          duration: null,
          thumbnail: null,
          uploader: null,
        });
      }
      if (edges.length < PLAYLIST_PAGE_SIZE) break;
    }
    const probe: ProbeResult = {
      kind: "playlist",
      title: `Dailymotion playlist #${playlistId}`,
      uploader: null,
      duration: null,
      thumbnail: null,
      formats: [],
      entries,
      originalUrl: requestedUrl,
    };
    return {
      requestedUrl,
      backend: "dailymotion",
      capability: {
        kind: entries.length ? "supported" : "unsupported",
        reason: entries.length
          ? null
          : "No public videos were found in this playlist.",
        backend: "dailymotion",
      },
      probe,
      sources: [],
      warnings: [],
    };
  }

  private async getAccessToken(): Promise<string> {
    if (this.accessToken) return this.accessToken;
    const body = new URLSearchParams({
      client_id: "f1a362d288c1b98099c7",
      client_secret: "eea605b96e01c796ff369935357eca920c5da4c5",
      grant_type: "client_credentials",
    });
    const response = await this.fetcher(
      "https://graphql.api.dailymotion.com/oauth/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      },
    );
    if (!response.ok) throw classifyFailure(response.status);
    const token = stringValue(
      (await readJson(response, "Dailymotion")).access_token,
    );
    if (!token) throw new Error("Dailymotion returned no API access token.");
    this.accessToken = token;
    return token;
  }
}

function dailymotionVideoId(url: URL): string | null {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "dai.ly") return /^\/([^/?#_]+)/.exec(url.pathname)?.[1] ?? null;
  if (
    !/^dailymotion\.[a-z]{2,3}$/i.test(host) &&
    !host.endsWith(".dailymotion.com")
  )
    return null;
  return (
    /^\/(?:video|embed\/video|crawler\/video)\/([^/?#_]+)/i.exec(
      url.pathname,
    )?.[1] ??
    (url.pathname.includes("/player/") ? url.searchParams.get("video") : null)
  );
}

function dailymotionPlaylistId(url: URL): string | null {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!/^dailymotion\.[a-z]{2,3}$/i.test(host)) return null;
  return /^\/playlist\/(x[0-9a-z]+)/i.exec(url.pathname)?.[1] ?? null;
}

function extractSources(value: unknown): ResolvedMediaSource[] {
  const qualities = asRecord(value);
  if (!qualities) return [];
  const result: ResolvedMediaSource[] = [];
  const seen = new Set<string>();
  for (const [quality, media] of Object.entries(qualities)) {
    for (const item of records(media)) {
      const url = httpUrl(item.url)?.split("#")[0];
      if (
        !url ||
        seen.has(url) ||
        stringValue(item.type) === "application/vnd.lumberjack.manifest"
      )
        continue;
      seen.add(url);
      const hls =
        stringValue(item.type)?.toLowerCase().includes("mpegurl") ||
        new URL(url).pathname.endsWith(".m3u8");
      result.push({
        url,
        kind: hls ? "hls" : "direct",
        formatId: `${hls ? "hls" : "http"}-${quality}`,
        resolution: quality === "auto" ? "HLS" : `${quality}p`,
      });
    }
  }
  return result.sort(
    (left, right) => Number(right.kind === "hls") - Number(left.kind === "hls"),
  );
}

function bestThumbnail(posters: Record<string, unknown> | null): string | null {
  if (!posters) return null;
  return (
    Object.entries(posters)
      .sort(([left], [right]) => Number(right) - Number(left))
      .map(([, value]) => httpUrl(value))
      .find((value): value is string => value !== null) ?? null
  );
}

function classifyFailure(status: number): ExtractionFailure {
  return new ExtractionFailure(`Dailymotion returned HTTP ${status}.`, {
    kind:
      status === 401 || status === 403
        ? "auth"
        : status === 429
          ? "blocked"
          : "unsupported",
    reason: "The video may be private, unavailable, or temporarily blocked.",
    backend: "dailymotion",
  });
}
