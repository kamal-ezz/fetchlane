import type { ProbeFormat, ProbeResult } from "../../services/ytdlp";
import { probeFetch } from "../http";
import {
  ExtractionFailure,
  type ExtractionBackendModule,
  type ExtractionContext,
  type ExtractionResult,
} from "../types";
import { asRecord, httpUrl, readJson, stringValue } from "./native-media";

const BLUESKY_API_URL =
  "https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread";
const BLUESKY_HOSTS = new Set(["bsky.app", "main.bsky.dev"]);
const TITLE_MAX_LENGTH = 72;

type ProbeFetcher = typeof probeFetch;

interface BlueskyPostReference {
  handle: string;
  id: string;
}

interface BlueskyVideo {
  playlist: string;
  thumbnail: string | null;
}

export class BlueskyProbeBackend implements ExtractionBackendModule {
  readonly id = "bluesky" as const;

  constructor(private readonly fetcher: ProbeFetcher = probeFetch) {}

  canHandle(url: URL): boolean {
    return matchBlueskyPost(url) !== null;
  }

  async probe(url: string, _ctx: ExtractionContext): Promise<ExtractionResult> {
    const reference = matchBlueskyPost(new URL(url));
    if (!reference) {
      throw new Error("Bluesky extractor received an unsupported URL.");
    }

    const apiUrl = new URL(BLUESKY_API_URL);
    apiUrl.searchParams.set(
      "uri",
      `at://${reference.handle}/app.bsky.feed.post/${reference.id}`,
    );
    apiUrl.searchParams.set("depth", "0");
    apiUrl.searchParams.set("parentHeight", "0");

    const response = await this.fetcher(apiUrl.toString(), {
      headers: { "User-Agent": "Fetchlane/1.0 (+bluesky-probe)" },
    });
    if (!response.ok) throw classifyApiFailure(response.status);

    const post = parsePost(await readJson(response, "Bluesky"));
    const video = extractVideo(post);
    if (!video) {
      throw new ExtractionFailure(
        "This Bluesky post does not contain a native video.",
        {
          kind: "unsupported",
          reason: "No Bluesky-hosted video stream was found in this post.",
          backend: "bluesky",
        },
      );
    }

    return buildResult(url, reference, post, video);
  }
}

function matchBlueskyPost(url: URL): BlueskyPostReference | null {
  const hostname = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!BLUESKY_HOSTS.has(hostname)) return null;
  const match = /^\/profile\/([^/]+)\/post\/([a-z0-9]+)\/?$/i.exec(
    url.pathname,
  );
  if (!match) return null;
  const handle = decodePathSegment(match[1]);
  if (!handle) return null;
  return {
    handle,
    id: match[2],
  };
}

function decodePathSegment(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function parsePost(root: Record<string, unknown>): Record<string, unknown> {
  const thread = asRecord(root?.thread);
  const post = asRecord(thread?.post);
  if (!post) throw new Error("Bluesky returned incomplete post data.");
  return post;
}

function extractVideo(post: Record<string, unknown>): BlueskyVideo | null {
  const embed = asRecord(post.embed);
  const direct = videoFromEmbed(embed);
  if (direct) return direct;
  return videoFromEmbed(asRecord(embed?.media));
}

function videoFromEmbed(
  embed: Record<string, unknown> | null,
): BlueskyVideo | null {
  const playlist = httpUrl(embed?.playlist);
  if (!playlist) return null;
  return {
    playlist,
    thumbnail: httpUrl(embed?.thumbnail),
  };
}

function buildResult(
  requestedUrl: string,
  reference: BlueskyPostReference,
  post: Record<string, unknown>,
  video: BlueskyVideo,
): ExtractionResult {
  const author = asRecord(post.author);
  const record = asRecord(post.record);
  const text = stringValue(record?.text)?.trim() ?? "";
  const source = {
    url: video.playlist,
    kind: "hls" as const,
    formatId: "hls",
    resolution: "HLS",
    vcodec: "unknown",
    acodec: "unknown",
  };
  const format: ProbeFormat = {
    formatId: source.formatId,
    ext: "mp4",
    resolution: source.resolution,
    fps: null,
    vcodec: source.vcodec,
    acodec: source.acodec,
    filesize: null,
    filesizeApprox: null,
    tbr: null,
    abr: null,
    note: "HLS manifest",
  };
  const probe: ProbeResult = {
    kind: "video",
    title: postTitle(text, reference.id),
    uploader:
      stringValue(author?.displayName) ?? stringValue(author?.handle) ?? null,
    duration: null,
    thumbnail: video.thumbnail,
    formats: [format],
    entries: [],
    originalUrl: requestedUrl,
  };

  return {
    requestedUrl,
    backend: "bluesky",
    capability: {
      kind: "supported",
      reason: null,
      backend: "bluesky",
    },
    probe,
    sources: [source],
    warnings: [],
  };
}

function postTitle(text: string, id: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return `Bluesky video #${id}`;
  if (normalized.length <= TITLE_MAX_LENGTH) return normalized;
  return `${normalized.slice(0, TITLE_MAX_LENGTH - 1).trimEnd()}…`;
}

function classifyApiFailure(status: number): ExtractionFailure {
  if (status === 401 || status === 403) {
    return new ExtractionFailure("Bluesky denied access to this post.", {
      kind: "auth",
      reason: "The post may be private or require an authenticated session.",
      backend: "bluesky",
    });
  }
  if (status === 429) {
    return new ExtractionFailure("Bluesky is rate-limiting requests.", {
      kind: "blocked",
      reason: "Wait a moment, then try this Bluesky post again.",
      backend: "bluesky",
    });
  }
  return new ExtractionFailure(
    `Bluesky could not return this post (HTTP ${status}).`,
    {
      kind: "unsupported",
      reason: "The post may be unavailable, deleted, or unsupported.",
      backend: "bluesky",
    },
  );
}
