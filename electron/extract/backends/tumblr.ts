import { probeFetch, readBodyCapped } from "../http";
import {
  ExtractionFailure,
  type ExtractionBackendModule,
  type ExtractionContext,
  type ExtractionResult,
} from "../types";
import {
  compactTitle,
  htmlAttribute,
  httpUrl,
  metaContent,
  nativeMediaResult,
} from "./native-media";

type ProbeFetcher = typeof probeFetch;

interface TumblrReference {
  blog: string;
  id: string;
}

export class TumblrProbeBackend implements ExtractionBackendModule {
  readonly id = "tumblr" as const;
  constructor(private readonly fetcher: ProbeFetcher = probeFetch) {}

  canHandle(url: URL): boolean {
    return tumblrReference(url) !== null;
  }

  async probe(url: string, ctx: ExtractionContext): Promise<ExtractionResult> {
    const reference = tumblrReference(new URL(url));
    if (!reference)
      throw new Error("Tumblr extractor received an unsupported URL.");
    const canonical = `https://${reference.blog}.tumblr.com/post/${reference.id}`;
    const response = await this.fetcher(canonical, {
      headers: { "User-Agent": "WhatsApp/2.0" },
    });
    if (!response.ok) throw classifyFailure(response.status);
    const html = await readBodyCapped(response);
    const video =
      httpUrl(metaContent(html, "og:video")) ?? firstVideoSource(html);
    if (!video) {
      const embed = firstIframe(html);
      if (embed) {
        return ctx.probeNested(embed, { skipBackends: ["tumblr"] });
      }
      throw new ExtractionFailure(
        "No Tumblr-hosted video was found in this post.",
        {
          kind: "unsupported",
          reason:
            "The post has no native video or uses an unsupported external embed.",
          backend: "tumblr",
        },
      );
    }
    const rawTitle =
      metaContent(html, "og:title") ??
      /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ??
      null;
    return nativeMediaResult({
      backend: "tumblr",
      requestedUrl: url,
      title: compactTitle(rawTitle, `Tumblr video #${reference.id}`),
      uploader: reference.blog,
      thumbnail: httpUrl(metaContent(html, "og:image")),
      sources: [
        {
          url: video,
          kind: video.includes(".m3u8") ? "hls" : "direct",
          formatId: "tumblr",
        },
      ],
    });
  }
}

function tumblrReference(url: URL): TumblrReference | null {
  const host = url.hostname.toLowerCase();
  let match = /^([a-z0-9-]+)\.tumblr\.com$/i.exec(host);
  if (match) {
    const id = /^\/(?:post|video)\/([0-9]+)/i.exec(url.pathname)?.[1];
    return id ? { blog: match[1], id } : null;
  }
  if (host === "www.tumblr.com" || host === "tumblr.com") {
    match = /^\/([a-z0-9-]+)\/([0-9]+)/i.exec(url.pathname);
    return match ? { blog: match[1], id: match[2] } : null;
  }
  return null;
}

function firstVideoSource(html: string): string | null {
  for (const match of html.matchAll(/<(?:video|source)\b[^>]*>/gi)) {
    const url = httpUrl(htmlAttribute(match[0], "src"));
    if (url) return url;
  }
  return null;
}

function firstIframe(html: string): string | null {
  for (const match of html.matchAll(/<iframe\b[^>]*>/gi)) {
    const url = httpUrl(htmlAttribute(match[0], "src"));
    if (url) return url;
  }
  return null;
}

function classifyFailure(status: number): ExtractionFailure {
  return new ExtractionFailure(`Tumblr returned HTTP ${status}.`, {
    kind:
      status === 401 || status === 403
        ? "auth"
        : status === 429
          ? "blocked"
          : "unsupported",
    reason: "The post may require login, be deleted, or be unavailable.",
    backend: "tumblr",
  });
}
