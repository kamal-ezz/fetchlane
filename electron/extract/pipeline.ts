import {
  ExtractionFailure,
  pickBestFailure,
  type ExtractionBackend,
  type ExtractionResult,
  type ExtractionBackendModule,
} from "./types";
import { assertSafeProbeUrl } from "../core/url-security";

type UrlGuard = (url: string) => Promise<string>;
type Wait = (ms: number) => Promise<void>;

const MAX_BROWSER_BLOCK_RETRIES = 2;
const BROWSER_RETRY_BASE_DELAY_MS = 500;

export class ExtractionPipeline {
  constructor(
    private readonly backends: readonly ExtractionBackendModule[],
    private readonly guardUrl: UrlGuard = assertSafeProbeUrl,
    private readonly wait: Wait = delay,
  ) {}

  async probe(url: string): Promise<ExtractionResult> {
    return this.probeWithContext(url, 0, new Set<ExtractionBackend>());
  }

  private async probeWithContext(
    url: string,
    depth: number,
    skipBackends: ReadonlySet<ExtractionBackend>,
  ): Promise<ExtractionResult> {
    if (depth > 3) {
      throw new Error(
        "Extraction nesting went too deep while following embeds.",
      );
    }
    const safeUrl = await this.guardUrl(url);
    const parsed = new URL(safeUrl);
    const backendErrors: string[] = [];
    const classifiedFailures: ExtractionFailure[] = [];
    for (const backend of this.backends) {
      if (skipBackends.has(backend.id)) continue;
      if (!(await backend.canHandle(parsed))) continue;
      let retries = 0;
      for (;;) {
        try {
          const result = await backend.probe(safeUrl, {
            depth,
            probeNested: (nestedUrl, options = {}) =>
              this.probeWithContext(
                nestedUrl,
                depth + 1,
                new Set([...skipBackends, ...(options.skipBackends ?? [])]),
              ),
          });
          if (result) {
            const retryWarning =
              retries > 0
                ? [
                    `Browser probing recovered after ${retries === 1 ? "one retry" : `${retries} retries`}.`,
                  ]
                : [];
            result.warnings = [
              ...backendErrors,
              ...retryWarning,
              ...result.warnings,
            ];
            return result;
          }
          break;
        } catch (error) {
          if (isRetryableBrowserBlock(backend.id, error, retries)) {
            await this.wait(BROWSER_RETRY_BASE_DELAY_MS * 2 ** retries);
            retries++;
            continue;
          }
          if (error instanceof ExtractionFailure) {
            classifiedFailures.push(error);
            backendErrors.push(`${backend.id} probe failed: ${error.message}`);
          } else {
            backendErrors.push(
              `${backend.id} probe failed: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
          break;
        }
      }
    }
    if (classifiedFailures.length) {
      const best = pickBestFailure(classifiedFailures);
      return {
        requestedUrl: safeUrl,
        backend: best.capability.backend ?? "generic",
        capability: best.capability,
        probe: null,
        sources: [],
        warnings: [...backendErrors, ...best.warnings],
      };
    }
    if (backendErrors.length) {
      throw new Error(backendErrors.join(" "));
    }
    throw new Error("No extraction backend could handle this URL.");
  }
}

function isRetryableBrowserBlock(
  backend: ExtractionBackend,
  error: unknown,
  retries: number,
): boolean {
  return (
    backend === "browser" &&
    retries < MAX_BROWSER_BLOCK_RETRIES &&
    error instanceof ExtractionFailure &&
    error.capability.kind === "blocked"
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
