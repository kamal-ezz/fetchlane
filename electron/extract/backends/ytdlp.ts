import { YtdlpBin } from "../../ytdlp";
import type {
  ExtractionBackendModule,
  ExtractionContext,
  ExtractionFailure,
  ExtractionResult,
} from "../types";
import { ExtractionFailure as Failure } from "../types";

export class YtdlpProbeBackend implements ExtractionBackendModule {
  readonly id = "ytdlp" as const;

  constructor(private readonly ytdlp: YtdlpBin) {}

  canHandle(_url: URL): boolean {
    return true;
  }

  async probe(url: string, _ctx: ExtractionContext): Promise<ExtractionResult> {
    let probe;
    try {
      probe = await this.ytdlp.probeUrl(url);
    } catch (error) {
      throw classifyYtdlpError(error);
    }
    return {
      requestedUrl: url,
      backend: this.id,
      capability: {
        kind: "supported",
        reason: null,
        backend: this.id,
      },
      probe,
      sources: [],
      warnings: [],
    };
  }
}

export function classifyYtdlpError(error: unknown): ExtractionFailure {
  const message = error instanceof Error ? error.message : String(error);
  const normalized = message.toLowerCase();
  const failure = (
    kind: "drm" | "auth" | "blocked" | "unsupported",
    friendlyMessage: string,
    reason: string,
  ) =>
    new Failure(friendlyMessage, {
      kind,
      reason,
      backend: "ytdlp",
    });

  if (/\b(?:drm|widevine|fairplay|encrypted media)\b/i.test(normalized)) {
    return failure(
      "drm",
      "This page appears to use DRM, so Fetchlane cannot download it.",
      "The media is DRM-protected. Fetchlane does not bypass content protection.",
    );
  }
  if (
    /\b(?:login|log in|sign in|authentication|cookies?|members[- ]only|private video)\b/i.test(
      normalized,
    )
  ) {
    return failure(
      "auth",
      "This page needs an authenticated session before it can be downloaded.",
      "Choose a browser under Settings → Cookies from browser, then try again.",
    );
  }
  if (/\b(?:geo[- ]?restricted|not available in your country|geographic restriction)\b/i.test(normalized)) {
    return failure(
      "blocked",
      "This media is not available from your current region.",
      "The site reported a geographic restriction.",
    );
  }
  if (
    /\b(?:captcha|cloudflare|forbidden|access denied|too many requests|http error 429|rate limit)\b/i.test(
      normalized,
    )
  ) {
    return failure(
      "blocked",
      "The site is blocking or rate-limiting automated access right now.",
      "Wait a moment, configure browser cookies if needed, and try again.",
    );
  }
  if (/\b(?:timed? out|network is unreachable|name resolution|connection (?:reset|refused)|temporary failure)\b/i.test(normalized)) {
    return failure(
      "blocked",
      "Fetchlane could not reach the site.",
      "Check your connection or proxy settings, then try again.",
    );
  }
  if (/\b(?:video unavailable|has been removed|has been deleted|no longer available)\b/i.test(normalized)) {
    return failure(
      "unsupported",
      "This media is unavailable or has been removed.",
      "The site did not provide downloadable media for this URL.",
    );
  }
  if (/\b(?:unsupported url|no suitable extractor|not a valid url)\b/i.test(normalized)) {
    return failure(
      "unsupported",
      "This site or URL is not currently supported.",
      "No extraction backend found downloadable media at this URL.",
    );
  }
  return failure(
    "unsupported",
    "Fetchlane could not find downloadable media on this page.",
    "The page may be unsupported, unavailable, or require browser cookies.",
  );
}
