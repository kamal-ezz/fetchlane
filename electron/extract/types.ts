import type { ProbeResult } from "../services/ytdlp";

export type ExtractionBackend = "ytdlp" | "generic" | "ajax" | "browser" | "adapter";

export type CapabilityKind =
  | "supported"
  | "fallback"
  | "unsupported"
  | "drm"
  | "auth"
  | "blocked";

export interface ExtractionCapability {
  kind: CapabilityKind;
  reason: string | null;
  backend: ExtractionBackend | null;
}

export interface ResolvedMediaSource {
  url: string;
  kind: "direct" | "hls" | "dash";
  formatId?: string;
  headers?: Record<string, string>;
}

export interface ExtractionResult {
  requestedUrl: string;
  backend: ExtractionBackend;
  capability: ExtractionCapability;
  probe: ProbeResult | null;
  sources: ResolvedMediaSource[];
  warnings: string[];
}

export interface ExtractionContext {
  cookiesArgs(): string[];
  depth: number;
  probeNested(url: string, options?: { skipBackends?: ExtractionBackend[] }): Promise<ExtractionResult>;
}

export interface ExtractionBackendModule {
  id: ExtractionBackend;
  canHandle(url: URL): Promise<boolean> | boolean;
  probe(url: string, ctx: ExtractionContext): Promise<ExtractionResult | null>;
}

export interface SiteAdapter {
  id: string;
  match(url: URL): Promise<boolean> | boolean;
  probe(url: string, ctx: ExtractionContext): Promise<ExtractionResult | null>;
}

export class ExtractionFailure extends Error {
  constructor(
    message: string,
    readonly capability: ExtractionCapability,
    readonly warnings: string[] = [],
  ) {
    super(message);
  }
}

export function pickBestFailure(
  failures: readonly ExtractionFailure[],
): ExtractionFailure {
  return (
    failures.find((failure) => failure.capability.kind === "drm") ??
    failures.find((failure) => failure.capability.kind === "auth") ??
    failures.find((failure) => failure.capability.kind === "blocked") ??
    failures[0]
  );
}
