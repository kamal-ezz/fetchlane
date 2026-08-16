import type { ExtractionResult } from "./types";
import { ExtractionFailure } from "./types";
import { classifyYtdlpError } from "./classify-ytdlp";
import { assertSafeProbeUrl } from "../core/url-security";
import type { YtdlpBin } from "../services/ytdlp";

type UrlGuard = (url: string) => Promise<string>;

// yt-dlp is the only extractor Fetchlane supports; a URL it cannot handle is
// reported as a classified capability rather than a raw process error.
export class ExtractionPipeline {
  constructor(
    private readonly ytdlp: YtdlpBin,
    private readonly guardUrl: UrlGuard = assertSafeProbeUrl,
  ) {}

  async probe(url: string): Promise<ExtractionResult> {
    const safeUrl = await this.guardUrl(url);
    try {
      return {
        requestedUrl: safeUrl,
        capability: { kind: "supported", reason: null },
        probe: await this.ytdlp.probeUrl(safeUrl),
        warnings: [],
      };
    } catch (error) {
      const failure =
        error instanceof ExtractionFailure ? error : classifyYtdlpError(error);
      return {
        requestedUrl: safeUrl,
        capability: failure.capability,
        probe: null,
        warnings: [`yt-dlp probe failed: ${failure.message}`],
      };
    }
  }
}
