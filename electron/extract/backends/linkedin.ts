import { probeFetch, readBodyCapped } from "../http";
import {
  ExtractionFailure,
  type ExtractionBackendModule,
  type ExtractionContext,
  type ExtractionResult,
  type ResolvedMediaSource,
} from "../types";
import {
  compactTitle,
  htmlAttribute,
  httpUrl,
  metaContent,
  nativeMediaResult,
  records,
  stringValue,
} from "./native-media";
import {
  type NativeCookieProvider,
  pageHeaders,
  sourceWithContext,
} from "./native-session";

type ProbeFetcher = typeof probeFetch;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/136 Safari/537.36";

export class LinkedinProbeBackend implements ExtractionBackendModule {
  readonly id = "linkedin" as const;
  constructor(
    private readonly fetcher: ProbeFetcher = probeFetch,
    private readonly cookieProvider?: NativeCookieProvider,
  ) {}

  canHandle(url: URL): boolean {
    return linkedinPostId(url) !== null;
  }

  async probe(url: string, _ctx: ExtractionContext): Promise<ExtractionResult> {
    const id = linkedinPostId(new URL(url));
    if (!id) throw new Error("LinkedIn extractor received an unsupported URL.");
    const response = await this.fetcher(url, {
      headers: await pageHeaders(this.cookieProvider, url, {
        "User-Agent": USER_AGENT,
      }),
    });
    if (!response.ok) throw classifyFailure(response.status);
    const html = await readBodyCapped(response);
    const videoTag = /<video\b[^>]*>/i.exec(html)?.[0] ?? null;
    const rawSources = videoTag ? parseSources(videoTag) : [];
    const sources = await Promise.all(
      rawSources.map((source) =>
        sourceWithContext(source, this.cookieProvider, url, USER_AGENT),
      ),
    );
    if (!sources.length) {
      throw new ExtractionFailure(
        "No public LinkedIn video was found in this post.",
        {
          kind: "auth",
          reason:
            "LinkedIn may require the browser session to be signed in, or the post has no video.",
          backend: "linkedin",
        },
      );
    }
    return nativeMediaResult({
      backend: "linkedin",
      requestedUrl: url,
      title: compactTitle(
        metaContent(html, "og:title"),
        `LinkedIn video #${id}`,
      ),
      uploader: jsonLdAuthor(html),
      thumbnail: httpUrl(metaContent(html, "og:image")),
      sources,
    });
  }
}

function linkedinPostId(url: URL): string | null {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host !== "linkedin.com") return null;
  return (
    /-(\d+)-[\w]{4}\/?$/i.exec(url.pathname)?.[1] ??
    /^\/feed\/update\/urn:li:activity:(\d+)/i.exec(url.pathname)?.[1] ??
    null
  );
}

function parseSources(videoTag: string): ResolvedMediaSource[] {
  const raw = htmlAttribute(videoTag, "data-sources");
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return [];
  }
  return records(parsed).flatMap((source, index) => {
    const url = httpUrl(source.src);
    return url
      ? [{ url, kind: "direct" as const, formatId: `http-${index + 1}` }]
      : [];
  });
}

function jsonLdAuthor(html: string): string | null {
  for (const match of html.matchAll(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(match[1]) as unknown;
    } catch {
      continue;
    }
    const candidates = Array.isArray(parsed) ? parsed : [parsed];
    for (const candidate of records(candidates)) {
      if (candidate["@type"] !== "SocialMediaPosting") continue;
      const author = candidate.author;
      const first = Array.isArray(author) ? author[0] : author;
      const name = stringValue(
        typeof first === "object" && first
          ? (first as Record<string, unknown>).name
          : null,
      );
      if (name) return name;
    }
  }
  return null;
}

function classifyFailure(status: number): ExtractionFailure {
  return new ExtractionFailure(`LinkedIn returned HTTP ${status}.`, {
    kind: status === 429 ? "blocked" : "auth",
    reason: "LinkedIn may require the browser session to be signed in.",
    backend: "linkedin",
  });
}
