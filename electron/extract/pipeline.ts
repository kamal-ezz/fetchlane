import { redactDiagnostics } from "../shared/diagnostics";
import type { ExtractionResult } from "./types";
import { ExtractionFailure } from "./types";
import { classifyYtdlpError } from "./classify-ytdlp";
import { scanPage, type MediaCandidate, type PageScan } from "./page-scan";
import { assertSafeProbeUrl } from "../core/url-security";
import { fetchHtmlPage } from "../services/page-fetch";
import type { ProbeResult, YtdlpBin } from "../services/ytdlp";

type UrlGuard = (url: string) => Promise<string>;
type PageScanner = (url: string, signal?: AbortSignal) => Promise<PageScan>;

const MAX_SCANNED_CANDIDATES = 4;

// yt-dlp probes every URL first. When it has no extractor for the site,
// Fetchlane scans the page itself for a stream and hands that stream back to
// yt-dlp, which downloads HLS, DASH, and plain files through its generic
// extractor. Anything still unresolved is reported as a classified capability
// rather than a raw process error.
export class ExtractionPipeline {
  constructor(
    private readonly ytdlp: YtdlpBin,
    private readonly guardUrl: UrlGuard = assertSafeProbeUrl,
    private readonly scanner: PageScanner = (url, signal) =>
      scanPage(url, fetchHtmlPage, { signal }),
  ) {}

  async probe(url: string, signal?: AbortSignal): Promise<ExtractionResult> {
    signal?.throwIfAborted();
    const safeUrl = await this.guardUrl(url);
    signal?.throwIfAborted();
    try {
      return {
        requestedUrl: safeUrl,
        capability: { kind: "supported", reason: null },
        probe: await this.ytdlp.probeUrl(safeUrl, { signal }),
        warnings: [],
      };
    } catch (error) {
      signal?.throwIfAborted();
      const failure = asFailure(error);
      const scanned =
        failure.capability.kind === "unsupported"
          ? await this.probeScannedPage(safeUrl, signal)
          : null;
      return scanned ?? failedResult(safeUrl, failure);
    }
  }

  private async probeScannedPage(
    pageUrl: string,
    signal?: AbortSignal,
  ): Promise<ExtractionResult | null> {
    let scan: PageScan;
    try {
      scan = await this.scanner(pageUrl, signal);
    } catch {
      signal?.throwIfAborted();
      return null;
    }
    for (const candidate of scan.media.slice(0, MAX_SCANNED_CANDIDATES)) {
      signal?.throwIfAborted();
      const result = await this.probeCandidate(
        pageUrl,
        scan.title,
        candidate,
        signal,
      );
      if (result) return result;
    }
    return null;
  }

  // The result that settles the page, or null to try the next candidate.
  private async probeCandidate(
    pageUrl: string,
    pageTitle: string | null,
    candidate: MediaCandidate,
    signal?: AbortSignal,
  ): Promise<ExtractionResult | null> {
    let mediaUrl: string;
    try {
      mediaUrl = await this.guardUrl(candidate.url);
    } catch {
      return null;
    }
    try {
      signal?.throwIfAborted();
      const probe = await this.ytdlp.probeUrl(mediaUrl, {
        signal,
        referer: candidate.pageUrl,
      });
      if (looksLikeAdCreative(probe)) return null;
      return {
        requestedUrl: pageUrl,
        capability: { kind: "supported", reason: null },
        probe: {
          ...probe,
          title: pageTitle ?? probe.title,
          referer: candidate.pageUrl,
        },
        warnings: [
          `yt-dlp does not support this site; found a ${candidate.kind.toUpperCase()} stream by scanning the page.`,
        ],
      };
    } catch (error) {
      signal?.throwIfAborted();
      const failure = asFailure(error);
      // A protected stream settles it: the other candidates are the same
      // media, and Fetchlane does not bypass content protection.
      return failure.capability.kind === "drm"
        ? failedResult(pageUrl, failure)
        : null;
    }
  }
}

// Pages often carry video ads in the same markup as the real player. A banner
// shape or a tiny frame gives a creative away; real video is never either.
export function looksLikeAdCreative(probe: ProbeResult): boolean {
  const frames = probe.formats
    .filter((format) => format.vcodec !== "none")
    .map((format) => /^(\d+)x(\d+)$/.exec(format.resolution ?? ""))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => ({ width: Number(match[1]), height: Number(match[2]) }))
    .filter(({ width, height }) => width > 0 && height > 0);
  if (!frames.length) return false;
  return frames.every(
    ({ width, height }) => width / height >= 4 || height < 120,
  );
}

function asFailure(error: unknown): ExtractionFailure {
  return error instanceof ExtractionFailure ? error : classifyYtdlpError(error);
}

function failedResult(
  requestedUrl: string,
  failure: ExtractionFailure,
): ExtractionResult {
  return {
    requestedUrl,
    capability: failure.capability,
    probe: null,
    warnings: [`yt-dlp probe failed: ${redactDiagnostics(failure.message)}`],
  };
}
