import { AjaxEmbedProbeBackend } from "./backends/ajax-embed";
import { BrowserProbeBackend } from "./backends/browser";
import { GenericProbeBackend } from "./backends/generic";
import { YtdlpProbeBackend } from "./backends/ytdlp";
import { ExtractionPipeline } from "./pipeline";
import type {
  ExtractionBackend,
  ExtractionBackendModule,
} from "./types";
import type { YtdlpBin } from "../services/ytdlp";

const PROBE_ORDER = [
  "ytdlp",
  "generic",
  "ajax",
  "browser",
] as const satisfies readonly ExtractionBackend[];

export interface ProbePipelineOptions {
  ytdlp: YtdlpBin;
}

export function createProbePipeline({
  ytdlp,
}: ProbePipelineOptions): ExtractionPipeline {
  return new ExtractionPipeline(
    PROBE_ORDER.map((backend) => createBackend(backend, ytdlp)),
  );
}

function createBackend(
  id: ExtractionBackend,
  ytdlp: YtdlpBin,
): ExtractionBackendModule {
  switch (id) {
    case "ytdlp":
      return new YtdlpProbeBackend(ytdlp);
    case "generic":
      return new GenericProbeBackend();
    case "ajax":
      return new AjaxEmbedProbeBackend();
    case "browser":
      return new BrowserProbeBackend();
  }
}
