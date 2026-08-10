import type { ProbeEntry, ProbeResult } from "../../services/ytdlp";
import { probeFetch, readBodyCapped } from "../http";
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
  millisecondsValue,
  nativeMediaResult,
  readJson,
  records,
  stringValue,
} from "./native-media";

const API_BASE = "https://api-v2.soundcloud.com";
type ProbeFetcher = typeof probeFetch;

export class SoundcloudProbeBackend implements ExtractionBackendModule {
  readonly id = "soundcloud" as const;
  private clientId: string | null = null;

  constructor(private readonly fetcher: ProbeFetcher = probeFetch) {}

  canHandle(url: URL): boolean {
    return soundcloudPath(url) !== null;
  }

  async probe(url: string, _ctx: ExtractionContext): Promise<ExtractionResult> {
    const path = soundcloudPath(new URL(url));
    if (!path)
      throw new Error("SoundCloud extractor received an unsupported URL.");
    const clientId = await this.getClientId();
    const endpoint = new URL(`${API_BASE}/resolve`);
    endpoint.searchParams.set("url", url);
    endpoint.searchParams.set("client_id", clientId);
    const response = await this.fetcher(endpoint.toString());
    if (!response.ok) throw classifyFailure(response.status);
    const info = await readJson(response, "SoundCloud");
    return path.kind === "set"
      ? playlistResult(url, info)
      : this.trackResult(url, info, clientId);
  }

  private async trackResult(
    url: string,
    info: Record<string, unknown>,
    clientId: string,
  ): Promise<ExtractionResult> {
    const media = asRecord(info.media);
    const transcodings = records(media?.transcodings);
    const settled = await Promise.all(
      transcodings.map(
        async (transcoding, index): Promise<ResolvedMediaSource | null> => {
          const endpoint = httpUrl(transcoding.url);
          const preset = stringValue(transcoding.preset) ?? `${index + 1}`;
          const format = asRecord(transcoding.format);
          const protocol = stringValue(format?.protocol);
          if (!endpoint || protocol?.includes("encrypted")) return null;
          const streamUrl = new URL(endpoint);
          streamUrl.searchParams.set("client_id", clientId);
          const response = await this.fetcher(streamUrl.toString());
          if (!response.ok) return null;
          const stream = await readJson(response, "SoundCloud");
          const resolved = httpUrl(stream.url);
          if (!resolved) return null;
          const hls =
            protocol === "hls" || new URL(resolved).pathname.endsWith(".m3u8");
          return {
            url: resolved,
            kind: hls ? "hls" : "direct",
            formatId: `${hls ? "hls" : "http"}-${preset}`,
            resolution:
              stringValue(format?.mime_type)?.split(";")[0] ?? undefined,
            vcodec: "none",
            acodec: "unknown",
          };
        },
      ),
    );
    const sources = settled.filter(
      (source): source is ResolvedMediaSource => source !== null,
    );
    if (!sources.length) {
      throw new ExtractionFailure(
        "SoundCloud returned no playable track stream.",
        {
          kind: info.policy === "BLOCK" ? "blocked" : "unsupported",
          reason: "The track may be region-blocked, private, or DRM-protected.",
          backend: "soundcloud",
        },
      );
    }
    const user = asRecord(info.user);
    return nativeMediaResult({
      backend: "soundcloud",
      requestedUrl: url,
      title: compactTitle(stringValue(info.title), "SoundCloud track"),
      uploader: stringValue(user?.username),
      duration: millisecondsValue(info.duration),
      thumbnail: httpUrl(info.artwork_url),
      sources,
    });
  }

  private async getClientId(): Promise<string> {
    if (this.clientId) return this.clientId;
    const homeResponse = await this.fetcher("https://soundcloud.com/");
    if (!homeResponse.ok) throw classifyFailure(homeResponse.status);
    const home = await readBodyCapped(homeResponse);
    const scripts = [...home.matchAll(/<script\b[^>]+src=["']([^"']+)["']/gi)]
      .map((match) => httpUrl(match[1]))
      .filter((value): value is string => value !== null)
      .reverse();
    for (const scriptUrl of scripts.slice(0, 24)) {
      const response = await this.fetcher(scriptUrl);
      if (!response.ok) continue;
      const script = await readBodyCapped(response);
      const id = /client_id\s*:\s*["']([0-9a-zA-Z]{32})["']/.exec(script)?.[1];
      if (id) {
        this.clientId = id;
        return id;
      }
    }
    throw new Error("Unable to discover SoundCloud's public client ID.");
  }
}

function soundcloudPath(url: URL): { kind: "track" | "set" } | null {
  const host = url.hostname.toLowerCase().replace(/^(?:www|m)\./, "");
  if (host !== "soundcloud.com") return null;
  const segments = url.pathname.split("/").filter(Boolean);
  if (
    segments.length < 2 ||
    new Set(["discover", "search", "you", "stream"]).has(segments[0])
  )
    return null;
  return {
    kind: segments[1] === "sets" && segments.length >= 3 ? "set" : "track",
  };
}

function playlistResult(
  requestedUrl: string,
  info: Record<string, unknown>,
): ExtractionResult {
  const entries: ProbeEntry[] = records(info.tracks).flatMap((track) => {
    const url = httpUrl(track.permalink_url);
    if (!url) return [];
    const user = asRecord(track.user);
    return [
      {
        url,
        title: stringValue(track.title),
        duration: millisecondsValue(track.duration),
        thumbnail: httpUrl(track.artwork_url),
        uploader: stringValue(user?.username),
      },
    ];
  });
  const user = asRecord(info.user);
  const probe: ProbeResult = {
    kind: "playlist",
    title: stringValue(info.title),
    uploader: stringValue(user?.username),
    duration: millisecondsValue(info.duration),
    thumbnail: httpUrl(info.artwork_url),
    formats: [],
    entries,
    originalUrl: requestedUrl,
  };
  return {
    requestedUrl,
    backend: "soundcloud",
    capability: {
      kind: entries.length ? "supported" : "unsupported",
      reason: entries.length
        ? null
        : "No public tracks were found in this set.",
      backend: "soundcloud",
    },
    probe,
    sources: [],
    warnings: [],
  };
}

function classifyFailure(status: number): ExtractionFailure {
  return new ExtractionFailure(`SoundCloud returned HTTP ${status}.`, {
    kind:
      status === 401 || status === 403
        ? "auth"
        : status === 429
          ? "blocked"
          : "unsupported",
    reason:
      status === 429
        ? "SoundCloud is rate-limiting requests."
        : "The track or set may be private or unavailable.",
    backend: "soundcloud",
  });
}
