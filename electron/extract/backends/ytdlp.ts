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

function classifyYtdlpError(error: unknown): ExtractionFailure {
  const message = error instanceof Error ? error.message : String(error);
  const normalized = message.toLowerCase();
  if (
    normalized.includes("drm") ||
    normalized.includes("widevine") ||
    normalized.includes("fairplay") ||
    normalized.includes("encrypted")
  ) {
    return new Failure("This page appears to use DRM, so Fetchlane cannot download it.", {
      kind: "drm",
      reason: "yt-dlp reported DRM or encrypted media.",
      backend: "ytdlp",
    });
  }
  if (
    normalized.includes("login") ||
    normalized.includes("sign in") ||
    normalized.includes("authentication") ||
    normalized.includes("cookies")
  ) {
    return new Failure("This page likely needs login cookies before it can be downloaded.", {
      kind: "auth",
      reason: "yt-dlp reported an authentication or cookie requirement.",
      backend: "ytdlp",
    });
  }
  if (
    normalized.includes("captcha") ||
    normalized.includes("cloudflare") ||
    normalized.includes("forbidden") ||
    normalized.includes("access denied") ||
    normalized.includes("429")
  ) {
    return new Failure("The site appears to be blocking automated access right now.", {
      kind: "blocked",
      reason: "yt-dlp reported a block, rate limit, or access denial.",
      backend: "ytdlp",
    });
  }
  return new Failure("yt-dlp could not extract downloadable media from this page.", {
    kind: "unsupported",
    reason: "yt-dlp did not recognize a supported extractor or media layout.",
    backend: "ytdlp",
  });
}
