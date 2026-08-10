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
  readJsonValue,
  records,
  stringValue,
  unsupportedFailure,
} from "./native-media";

type ProbeFetcher = typeof probeFetch;

interface RedditReference {
  slug: string;
  id: string;
}

export class RedditProbeBackend implements ExtractionBackendModule {
  readonly id = "reddit" as const;

  constructor(private readonly fetcher: ProbeFetcher = probeFetch) {}

  canHandle(url: URL): boolean {
    return matchRedditPost(url) !== null;
  }

  async probe(url: string, ctx: ExtractionContext): Promise<ExtractionResult> {
    const reference = matchRedditPost(new URL(url));
    if (!reference)
      throw new Error("Reddit extractor received an unsupported URL.");

    const apiUrl = new URL(`https://www.reddit.com/${reference.slug}/.json`);
    apiUrl.searchParams.set("raw_json", "1");
    const response = await this.fetcher(apiUrl.toString(), {
      headers: { "User-Agent": "Fetchlane/1.0 (+reddit-probe)" },
    });
    if (!response.ok) throw classifyFailure(response.status);

    const value = await readJsonValue(response, "Reddit");
    const listing = Array.isArray(value) ? asRecord(value[0]) : null;
    const data = asRecord(records(asRecord(listing?.data)?.children)[0]?.data);
    if (!data) throw new Error("Reddit returned incomplete post data.");

    const redditVideo = findRedditVideo(data);
    if (!redditVideo) {
      const externalUrl = httpUrl(data.url);
      if (externalUrl && !isRedditHost(new URL(externalUrl).hostname)) {
        return ctx.probeNested(externalUrl, { skipBackends: ["reddit"] });
      }
      throw unsupportedFailure(
        "reddit",
        "This Reddit post does not contain Reddit-hosted video.",
      );
    }

    const hls = withHlsOptions(httpUrl(redditVideo.hls_url));
    if (!hls)
      throw unsupportedFailure(
        "reddit",
        "This Reddit video is still processing or unavailable.",
      );
    const preview = asRecord(
      records(asRecord(data.preview)?.images)[0]?.source,
    );
    return nativeMediaResult({
      backend: "reddit",
      requestedUrl: url,
      title: compactTitle(
        stringValue(data.title),
        `Reddit video #${reference.id}`,
      ),
      uploader: stringValue(data.author),
      duration: numberValue(redditVideo.duration),
      thumbnail: httpUrl(preview?.url),
      sources: [
        {
          url: hls,
          kind: "hls",
          formatId: "hls",
          resolution: "HLS",
          vcodec: "unknown",
          acodec: "unknown",
        },
      ],
    });
  }
}

function matchRedditPost(url: URL): RedditReference | null {
  if (!isRedditHost(url.hostname)) return null;
  const match =
    /^\/(?:r|user)\/[^/]+\/comments\/([^/?#]+)(?:\/[^/?#]*)?\/?$/i.exec(
      url.pathname,
    ) ?? /^\/comments\/([^/?#]+)(?:\/[^/?#]*)?\/?$/i.exec(url.pathname);
  if (!match) return null;
  const commentsIndex = url.pathname.toLowerCase().indexOf("/comments/");
  return {
    slug: url.pathname.slice(1, commentsIndex + 10 + match[1].length),
    id: match[1],
  };
}

function isRedditHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, "");
  return (
    host === "reddit.com" ||
    host.endsWith(".reddit.com") ||
    host === "redditmedia.com"
  );
}

function findRedditVideo(
  data: Record<string, unknown>,
): Record<string, unknown> | null {
  const direct = asRecord(asRecord(data.secure_media)?.reddit_video);
  if (direct) return direct;
  const mediaVideo = asRecord(asRecord(data.media)?.reddit_video);
  if (mediaVideo) return mediaVideo;
  for (const crosspost of records(data.crosspost_parent_list)) {
    const video =
      asRecord(asRecord(crosspost.secure_media)?.reddit_video) ??
      asRecord(asRecord(crosspost.media)?.reddit_video);
    if (video) return video;
  }
  const metadata = asRecord(data.media_metadata);
  if (metadata) {
    for (const value of Object.values(metadata)) {
      const media = asRecord(value);
      if (media?.e !== "RedditVideo") continue;
      const hls = httpUrl(media.hlsUrl);
      if (hls) return { ...media, hls_url: hls };
    }
  }
  return null;
}

function withHlsOptions(value: string | null): string | null {
  if (!value) return null;
  const url = new URL(value);
  const current = url.searchParams.get("f");
  url.searchParams.set("f", current ? `${current},subsAll` : "hd,subsAll");
  return url.toString();
}

function classifyFailure(status: number): ExtractionFailure {
  const auth = status === 401 || status === 403;
  return new ExtractionFailure(`Reddit returned HTTP ${status}.`, {
    kind: auth ? "auth" : status === 429 ? "blocked" : "unsupported",
    reason: auth
      ? "The subreddit or post may require an authenticated session."
      : status === 429
        ? "Reddit is rate-limiting requests. Try again shortly."
        : "The post may be deleted or unavailable.",
    backend: "reddit",
  });
}
