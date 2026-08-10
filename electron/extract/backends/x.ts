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
  millisecondsValue,
  nativeMediaResult,
  numberValue,
  readJson,
  records,
  stringValue,
  unsupportedFailure,
} from "./native-media";
import {
  type NativeCookieProvider,
  pageHeaders,
  sourceWithContext,
} from "./native-session";

type ProbeFetcher = typeof probeFetch;
type XReference =
  | { kind: "status"; id: string }
  | { kind: "space"; id: string };

interface XApiSession {
  headers: Record<string, string>;
  authenticated: boolean;
}

const API_BASE = "https://api.x.com/1.1";
const GRAPHQL_BASE = "https://x.com/i/api/graphql";
const SPACE_QUERY_ID = "HPEisOmj1epUNLCWTYhUWw/AudioSpaceById";
const X_BEARER_TOKEN =
  "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/136 Safari/537.36";

const SPACE_FEATURES = {
  dont_mention_me_view_api_enabled: true,
  interactive_text_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  responsive_web_enhance_cards_enabled: true,
  responsive_web_uc_gql_enabled: true,
  spaces_2022_h2_clipping: true,
  spaces_2022_h2_spaces_communities: false,
  standardized_nudges_misinfo: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: false,
  vibe_api_enabled: true,
} as const;

export class XProbeBackend implements ExtractionBackendModule {
  readonly id = "x" as const;
  private guestToken: string | null = null;

  constructor(
    private readonly fetcher: ProbeFetcher = probeFetch,
    private readonly cookieProvider?: NativeCookieProvider,
  ) {}

  canHandle(url: URL): boolean {
    return xReference(url) !== null;
  }

  async probe(url: string, _ctx: ExtractionContext): Promise<ExtractionResult> {
    const reference = xReference(new URL(url));
    if (!reference) throw new Error("X extractor received an unsupported URL.");
    return reference.kind === "space"
      ? this.probeSpace(url, reference.id)
      : this.probeStatus(url, reference.id);
  }

  private async probeStatus(
    url: string,
    id: string,
  ): Promise<ExtractionResult> {
    const endpoint = new URL("https://cdn.syndication.twimg.com/tweet-result");
    endpoint.searchParams.set("id", id);
    endpoint.searchParams.set("token", syndicationToken(id));
    const response = await this.fetcher(endpoint.toString(), {
      headers: { "User-Agent": "Googlebot" },
    });
    if (!response.ok) throw classifyFailure(response.status);
    const status = await readJson(response, "X");
    const media = [
      ...records(status.mediaDetails),
      ...records(asRecord(status.quoted_tweet)?.mediaDetails),
    ].find((entry) => asRecord(entry.video_info) !== null);
    const video = asRecord(media?.video_info);
    const sources = variantSources(video?.variants);
    if (!sources.length) {
      throw new ExtractionFailure(
        "This X status does not contain a native video or GIF.",
        {
          kind: "unsupported",
          reason: "No X-hosted video variants were found in this status.",
          backend: "x",
        },
      );
    }
    const user = asRecord(status.user);
    const name = stringValue(user?.name);
    const text = stringValue(status.text) ?? stringValue(status.full_text);
    return nativeMediaResult({
      backend: "x",
      requestedUrl: url,
      title: compactTitle(
        name && text ? `${name} - ${text}` : text,
        `X video #${id}`,
      ),
      uploader: name ?? stringValue(user?.screen_name),
      duration: millisecondsValue(video?.duration_millis),
      thumbnail: httpUrl(media?.media_url_https) ?? httpUrl(media?.media_url),
      sources,
      warnings: [
        "X syndication can expose fewer formats than an authenticated browser session.",
      ],
    });
  }

  private async probeSpace(
    requestedUrl: string,
    id: string,
  ): Promise<ExtractionResult> {
    const endpoint = new URL(`${GRAPHQL_BASE}/${SPACE_QUERY_ID}`);
    endpoint.searchParams.set(
      "variables",
      JSON.stringify({
        id,
        isMetatagsQuery: true,
        withDownvotePerspective: false,
        withReactionsMetadata: false,
        withReactionsPerspective: false,
        withReplays: true,
        withSuperFollowsUserFields: true,
        withSuperFollowsTweetFields: true,
      }),
    );
    endpoint.searchParams.set("features", JSON.stringify(SPACE_FEATURES));
    const spaceResponse = await this.apiJson(endpoint.toString(), id);
    const root = spaceResponse.root;
    const space = asRecord(asRecord(root.data)?.audioSpace);
    if (!space) {
      throw new ExtractionFailure("This X Space could not be found.", {
        kind: hasAuthorizationError(root) ? "auth" : "unsupported",
        reason:
          firstApiErrorMessage(root) ??
          "The Space may be private, deleted, or unavailable.",
        backend: "x",
      });
    }
    const metadata = asRecord(space.metadata);
    if (!metadata) {
      throw unsupportedFailure("x", "X returned incomplete Space metadata.");
    }
    const state = stringValue(metadata.state)?.toLowerCase() ?? "unknown";
    if (state === "notstarted") {
      throw unsupportedFailure("x", "This X Space has not started yet.");
    }
    if (
      state !== "running" &&
      metadata.is_space_available_for_replay !== true
    ) {
      throw unsupportedFailure(
        "x",
        "This X Space ended and replay is disabled.",
      );
    }
    const mediaKey = stringValue(metadata.media_key);
    if (!mediaKey) {
      throw unsupportedFailure(
        "x",
        "X has not made this Space downloadable yet.",
      );
    }
    const mediaResponse = await this.apiJson(
      `${API_BASE}/live_video_stream/status/${encodeURIComponent(mediaKey)}`,
      mediaKey,
      spaceResponse.session,
    );
    const media = mediaResponse.root;
    const sourceData = asRecord(media.source);
    const streamUrl =
      httpUrl(sourceData?.noRedirectPlaybackUrl) ??
      httpUrl(sourceData?.location);
    if (!streamUrl) {
      throw unsupportedFailure(
        "x",
        state === "timedout"
          ? "This X Space ended but is not downloadable yet."
          : "X returned no playable stream for this Space.",
      );
    }
    const isAudio = streamUrl.includes("audio-space");
    const source = await sourceWithContext(
      {
        url: streamUrl,
        kind: "hls",
        formatId: isAudio ? "audio-space-hls" : "video-space-hls",
        resolution: isAudio
          ? state === "running"
            ? "Live audio HLS"
            : "Audio HLS"
          : state === "running"
            ? "Live video HLS"
            : "Video HLS",
        vcodec: isAudio ? "none" : "unknown",
        acodec: isAudio ? "aac" : "unknown",
      },
      this.cookieProvider,
      "https://x.com/",
      USER_AGENT,
    );
    const creator = asRecord(
      asRecord(asRecord(metadata.creator_results)?.result)?.legacy,
    );
    const thumbnail = httpUrl(creator?.profile_image_url_https)?.replace(
      "_normal",
      "_400x400",
    );
    return nativeMediaResult({
      backend: "x",
      requestedUrl,
      title: compactTitle(stringValue(metadata.title), `X Space #${id}`),
      uploader: stringValue(creator?.name) ?? stringValue(creator?.screen_name),
      thumbnail: thumbnail ?? null,
      sources: [source],
      warnings:
        state === "running"
          ? [
              "This Space is live; recording continues until the stream ends or the download is stopped.",
            ]
          : [],
    });
  }

  private async apiJson(
    url: string,
    id: string,
    initialSession?: XApiSession,
  ): Promise<{ root: Record<string, unknown>; session: XApiSession }> {
    let session = initialSession ?? (await this.apiSession(id));
    let response = await this.fetcher(url, { headers: session.headers });
    if (
      session.authenticated &&
      (response.status === 401 || response.status === 403)
    ) {
      await response.body?.cancel();
      session = await this.apiSession(id, true);
      response = await this.fetcher(url, { headers: session.headers });
    }
    if (!response.ok) throw classifyFailure(response.status, "space");
    let root = await readJson(response, "X");
    if (session.authenticated && hasAuthorizationError(root)) {
      session = await this.apiSession(id, true);
      const guestResponse = await this.fetcher(url, {
        headers: session.headers,
      });
      if (!guestResponse.ok)
        throw classifyFailure(guestResponse.status, "space");
      root = await readJson(guestResponse, "X");
    }
    return { root, session };
  }

  private async apiSession(
    id: string,
    forceGuest = false,
  ): Promise<XApiSession> {
    const cookies = (await this.cookieProvider?.("https://x.com/")) ?? [];
    const csrf = cookies.find((cookie) => cookie.name === "ct0")?.value;
    const authenticated =
      !forceGuest &&
      Boolean(csrf) &&
      cookies.some((cookie) => cookie.name === "auth_token");
    const baseHeaders = {
      Authorization: `Bearer ${X_BEARER_TOKEN}`,
      "User-Agent": USER_AGENT,
    };
    if (authenticated && csrf) {
      const headers = await pageHeaders(
        this.cookieProvider,
        `${API_BASE}/guest/activate.json`,
        baseHeaders,
      );
      headers["x-csrf-token"] = csrf;
      headers["x-twitter-active-user"] = "yes";
      headers["x-twitter-auth-type"] = "OAuth2Session";
      headers["x-twitter-client-language"] = "en";
      return { headers, authenticated: true };
    }
    const headers: Record<string, string> = { ...baseHeaders };
    if (!this.guestToken) {
      const response = await this.fetcher(`${API_BASE}/guest/activate.json`, {
        method: "POST",
        headers,
      });
      if (!response.ok) throw classifyFailure(response.status, "space");
      this.guestToken = stringValue(
        (await readJson(response, "X")).guest_token,
      );
      if (!this.guestToken) {
        throw new ExtractionFailure(
          `X returned no guest token for Space ${id}.`,
          {
            kind: "blocked",
            reason:
              "X did not establish a public API session. Try again shortly.",
            backend: "x",
          },
        );
      }
    }
    headers["x-guest-token"] = this.guestToken;
    return { headers, authenticated: false };
  }
}

function xReference(url: URL): XReference | null {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!["x.com", "twitter.com", "mobile.twitter.com"].includes(host))
    return null;
  const space = /^\/i\/spaces\/([0-9a-z]{13})\/?$/i.exec(url.pathname)?.[1];
  if (space) return { kind: "space", id: space };
  const status =
    /^\/(?:i\/web|[^/]+)\/status(?:es)?\/(\d+)/i.exec(url.pathname)?.[1] ??
    /^\/statuses\/(\d+)/i.exec(url.pathname)?.[1] ??
    null;
  return status ? { kind: "status", id: status } : null;
}

function syndicationToken(id: string): string {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/[0.]/g, "");
}

function variantSources(value: unknown): ResolvedMediaSource[] {
  const seen = new Set<string>();
  return records(value).flatMap((variant, index) => {
    const url = httpUrl(variant.url);
    if (!url || seen.has(url)) return [];
    seen.add(url);
    const contentType = stringValue(variant.content_type) ?? "";
    const hls =
      contentType.includes("mpegurl") ||
      new URL(url).pathname.endsWith(".m3u8");
    const bitrate = numberValue(variant.bitrate);
    const dimensions = /\/(\d+x\d+)\//.exec(new URL(url).pathname)?.[1];
    return [
      {
        url,
        kind: hls ? ("hls" as const) : ("direct" as const),
        formatId: hls ? "hls" : `http-${bitrate ?? index + 1}`,
        resolution: dimensions ?? (hls ? "HLS" : undefined),
        tbr: bitrate === null ? undefined : bitrate / 1000,
      },
    ];
  });
}

function hasAuthorizationError(root: Record<string, unknown>): boolean {
  return records(root.errors).some((error) =>
    /authoriz|authenticat|permission/i.test(stringValue(error.message) ?? ""),
  );
}

function classifyFailure(
  status: number,
  mediaKind: "status" | "space" = "status",
): ExtractionFailure {
  return new ExtractionFailure(`X returned HTTP ${status}.`, {
    kind:
      status === 401 || status === 403
        ? "auth"
        : status === 429
          ? "blocked"
          : "unsupported",
    reason: `The ${mediaKind} may be private, deleted, age-gated, or rate-limited.`,
    backend: "x",
  });
}
