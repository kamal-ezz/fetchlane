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
  httpUrl,
  metaContent,
  nativeMediaResult,
} from "./native-media";
import { jsonStringValues } from "./instagram";
import {
  type NativeCookieProvider,
  pageHeaders,
  sourceWithContext,
} from "./native-session";

const PAGE_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/136 Safari/537.36";
const MEDIA_USER_AGENT = "facebookexternalhit/1.1";
type ProbeFetcher = typeof probeFetch;

export class FacebookProbeBackend implements ExtractionBackendModule {
  readonly id = "facebook" as const;
  constructor(
    private readonly fetcher: ProbeFetcher = probeFetch,
    private readonly cookieProvider?: NativeCookieProvider,
  ) {}

  canHandle(url: URL): boolean {
    return facebookVideoId(url) !== null;
  }

  async probe(url: string, _ctx: ExtractionContext): Promise<ExtractionResult> {
    const id = facebookVideoId(new URL(url));
    if (!id) throw new Error("Facebook extractor received an unsupported URL.");
    const response = await this.fetcher(url, {
      headers: await pageHeaders(this.cookieProvider, url, {
        "User-Agent": PAGE_USER_AGENT,
      }),
    });
    if (!response.ok) throw classifyFailure(response.status);
    const html = await readBodyCapped(response);
    const candidates = [
      ...jsonStringValues(html, [
        "playable_url_quality_hd",
        "playable_url",
        "browser_native_hd_url",
        "browser_native_sd_url",
        "progressive_url",
        "hls_playlist_url",
        "manifest_url",
      ]),
      metaContent(html, "og:video") ?? "",
    ];
    const sources: ResolvedMediaSource[] = [];
    const seen = new Set<string>();
    for (const candidate of candidates) {
      const mediaUrl = httpUrl(candidate);
      if (!mediaUrl || seen.has(mediaUrl)) continue;
      seen.add(mediaUrl);
      const path = new URL(mediaUrl).pathname.toLowerCase();
      const kind = path.endsWith(".m3u8")
        ? "hls"
        : path.endsWith(".mpd")
          ? "dash"
          : "direct";
      sources.push({
        url: mediaUrl,
        kind,
        formatId: `${kind}-${sources.length + 1}`,
      });
    }
    if (!sources.length) {
      const requiresLogin =
        /you must log in|login_form|loginbutton|checkpoint/i.test(html);
      throw new ExtractionFailure(
        "Facebook returned no playable video streams.",
        {
          kind: requiresLogin ? "auth" : "unsupported",
          reason: requiresLogin
            ? "Open the video in Fetchlane's browser, sign in, then try again."
            : "The post may not contain public video, or it may be unavailable.",
          backend: "facebook",
        },
      );
    }
    const contextualSources = await Promise.all(
      sources.map((source) =>
        sourceWithContext(source, this.cookieProvider, url, MEDIA_USER_AGENT),
      ),
    );
    return nativeMediaResult({
      backend: "facebook",
      requestedUrl: url,
      title: compactTitle(
        metaContent(html, "og:title"),
        `Facebook video #${id}`,
      ),
      thumbnail: httpUrl(metaContent(html, "og:image")),
      sources: contextualSources,
    });
  }
}

function facebookVideoId(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  if (host !== "facebook.com" && !host.endsWith(".facebook.com")) return null;
  if (/^\/reel\/(\d+)/i.test(url.pathname))
    return /^\/reel\/(\d+)/i.exec(url.pathname)?.[1] ?? null;
  const pathId =
    /\/(?:videos|posts)\/(?:[^/]+\/)?(pfbid[A-Za-z0-9]+|\d+)/i.exec(
      url.pathname,
    )?.[1];
  return (
    pathId ??
    url.searchParams.get("v") ??
    url.searchParams.get("video_id") ??
    url.searchParams.get("story_fbid") ??
    null
  );
}

function classifyFailure(status: number): ExtractionFailure {
  return new ExtractionFailure(`Facebook returned HTTP ${status}.`, {
    kind: status === 429 ? "blocked" : status === 404 ? "unsupported" : "auth",
    reason: "The video may require login, be private, or be rate-limited.",
    backend: "facebook",
  });
}
