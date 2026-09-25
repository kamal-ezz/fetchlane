import type { ProbeResult } from "@/lib/types";
import { formatDuration } from "@/lib/format";

export function capabilityDotColor(kind: string): string {
  if (kind === "supported") {
    return "bg-ok shadow-[0_0_0_3px_color-mix(in_srgb,var(--ok)_14%,transparent)]";
  }
  if (["unsupported", "blocked", "drm", "auth"].includes(kind)) {
    return "bg-danger shadow-[0_0_0_3px_color-mix(in_srgb,var(--danger)_14%,transparent)]";
  }
  return "bg-muted shadow-[0_0_0_3px_color-mix(in_srgb,var(--muted)_12%,transparent)]";
}

export function ProbeSummary({
  probeData,
  capabilityKind,
}: {
  probeData: ProbeResult | null;
  capabilityKind: string;
}) {
  if (probeData?.kind === "playlist") {
    return (
      <>
        <span>Playlist</span>
        <span>{probeData.entries.length} items</span>
      </>
    );
  }
  if (probeData?.duration != null) {
    return <span>{formatDuration(probeData.duration)}</span>;
  }
  return <span>{capabilityKind}</span>;
}
