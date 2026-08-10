import type { ExtractionResult, ResolvedMediaSource } from "@/lib/types";

export type NativeDownloadSource = ResolvedMediaSource & {
  kind: "direct" | "hls";
};

export function nativeDownloadSource(
  extraction: ExtractionResult,
): NativeDownloadSource | undefined {
  return extraction.sources.find(
    (source): source is NativeDownloadSource =>
      source.kind === "direct" || source.kind === "hls",
  );
}
