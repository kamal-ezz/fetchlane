import { probeFetch, readBodyCapped } from "../http";
import {
  ExtractionFailure,
  type ExtractionBackendModule,
  type ExtractionContext,
  type ExtractionResult,
} from "../types";
import {
  compactTitle,
  httpUrl,
  metaContent,
  nativeMediaResult,
} from "./native-media";
import {
  type NativeCookieProvider,
  pageHeaders,
  sourceWithContext,
} from "./native-session";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/136 Safari/537.36";
type ProbeFetcher = typeof probeFetch;

export class InstagramProbeBackend implements ExtractionBackendModule {
  readonly id = "instagram" as const;
  constructor(
    private readonly fetcher: ProbeFetcher = probeFetch,
    private readonly cookieProvider?: NativeCookieProvider,
  ) {}

  canHandle(url: URL): boolean {
    return instagramPostId(url) !== null;
  }

  async probe(url: string, _ctx: ExtractionContext): Promise<ExtractionResult> {
    const id = instagramPostId(new URL(url));
    if (!id)
      throw new Error("Instagram extractor received an unsupported URL.");
    const canonical = `https://www.instagram.com/p/${id}/`;
    const response = await this.fetcher(canonical, {
      headers: await pageHeaders(this.cookieProvider, canonical, {
        "User-Agent": USER_AGENT,
      }),
    });
    if (!response.ok) throw classifyFailure(response.status);
    const html = await readBodyCapped(response);
    const urls = new Set<string>();
    const ogVideo = httpUrl(metaContent(html, "og:video"));
    if (ogVideo) urls.add(ogVideo);
    for (const value of jsonStringValues(html, ["video_url", "videoUrl"])) {
      const mediaUrl = httpUrl(value);
      if (mediaUrl) urls.add(mediaUrl);
    }
    if (!urls.size) {
      const requiresLogin = /login|checkpoint_required|restricted/i.test(html);
      throw new ExtractionFailure(
        "Instagram returned no playable post video.",
        {
          kind: requiresLogin ? "auth" : "unsupported",
          reason: requiresLogin
            ? "Open the post in Fetchlane's browser, sign in, then try again."
            : "The post may contain only images, be private, or be unavailable.",
          backend: "instagram",
        },
      );
    }
    const sources = await Promise.all(
      [...urls].map((mediaUrl, index) =>
        sourceWithContext(
          { url: mediaUrl, kind: "direct", formatId: `video-${index + 1}` },
          this.cookieProvider,
          canonical,
          USER_AGENT,
        ),
      ),
    );
    return nativeMediaResult({
      backend: "instagram",
      requestedUrl: url,
      title: compactTitle(
        metaContent(html, "og:title"),
        `Instagram video #${id}`,
      ),
      thumbnail: httpUrl(metaContent(html, "og:image")),
      sources,
    });
  }
}

function instagramPostId(url: URL): string | null {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host !== "instagram.com") return null;
  return (
    /^\/(?:[^/]+\/)?(?:p|tv|reels?)\/([^/?#&]+)/i.exec(url.pathname)?.[1] ??
    null
  );
}

export function jsonStringValues(
  html: string,
  keys: readonly string[],
): string[] {
  const alternatives = keys
    .map((key) => key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const regex = new RegExp(
    `"(?:${alternatives})"\\s*:\\s*("(?:\\\\.|[^"\\\\])*")`,
    "g",
  );
  const values: string[] = [];
  for (const match of html.matchAll(regex)) {
    try {
      values.push(JSON.parse(match[1]) as string);
    } catch {
      /* Ignore malformed embedded state. */
    }
  }
  return values;
}

function classifyFailure(status: number): ExtractionFailure {
  return new ExtractionFailure(`Instagram returned HTTP ${status}.`, {
    kind: status === 429 ? "blocked" : status === 404 ? "unsupported" : "auth",
    reason: "The post may require login, be private, or be rate-limited.",
    backend: "instagram",
  });
}
