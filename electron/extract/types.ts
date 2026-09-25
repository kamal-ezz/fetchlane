import type { ProbeResult } from "../services/ytdlp";

export type CapabilityKind =
  | "supported"
  | "unsupported"
  | "drm"
  | "auth"
  | "blocked";

export interface ExtractionCapability {
  kind: CapabilityKind;
  reason: string | null;
}

export interface ExtractionResult {
  requestedUrl: string;
  capability: ExtractionCapability;
  probe: ProbeResult | null;
  warnings: string[];
}

export class ExtractionFailure extends Error {
  constructor(
    message: string,
    readonly capability: ExtractionCapability,
  ) {
    super(message);
  }
}
