import {
  ExtractionFailure,
  pickBestFailure,
  type ExtractionBackend,
  type ExtractionResult,
  type ExtractionBackendModule,
} from "./types";
import { assertSafeProbeUrl } from "../core/url-security";

type UrlGuard = (url: string) => Promise<string>;

export class ExtractionPipeline {
  constructor(
    private readonly backends: readonly ExtractionBackendModule[],
    private readonly guardUrl: UrlGuard = assertSafeProbeUrl,
  ) {}

  get backendOrder(): readonly ExtractionBackend[] {
    return this.backends.map((backend) => backend.id);
  }

  async probe(url: string): Promise<ExtractionResult> {
    return this.probeWithContext(url, 0, new Set<ExtractionBackend>());
  }

  private async probeWithContext(
    url: string,
    depth: number,
    skipBackends: ReadonlySet<ExtractionBackend>,
  ): Promise<ExtractionResult> {
    if (depth > 3) {
      throw new Error("Extraction nesting went too deep while following embeds.");
    }
    const safeUrl = await this.guardUrl(url);
    const parsed = new URL(safeUrl);
    const backendErrors: string[] = [];
    const classifiedFailures: ExtractionFailure[] = [];
    for (const backend of this.backends) {
      if (skipBackends.has(backend.id)) continue;
      if (!(await backend.canHandle(parsed))) continue;
      try {
        const result = await backend.probe(safeUrl, {
          cookiesArgs: () => [],
          depth,
          probeNested: (nestedUrl, options = {}) =>
            this.probeWithContext(
              nestedUrl,
              depth + 1,
              new Set([...skipBackends, ...(options.skipBackends ?? [])]),
            ),
        });
        if (result) {
          if (backendErrors.length) {
            result.warnings = [...backendErrors, ...result.warnings];
          }
          return result;
        }
      } catch (error) {
        if (error instanceof ExtractionFailure) {
          classifiedFailures.push(error);
          backendErrors.push(`${backend.id} probe failed: ${error.message}`);
        } else {
          backendErrors.push(
            `${backend.id} probe failed: ${error instanceof Error ? error.message : String(error)}`,
          );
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
