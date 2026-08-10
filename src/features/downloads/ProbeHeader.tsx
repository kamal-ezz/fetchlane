import type { ExtractionBackend, ProbeResult } from "@/lib/types";
import { formatDuration } from "@/lib/format";

export function capabilityDotColor(kind: string): string {
  if (kind === "supported") {
    return "bg-ok shadow-[0_0_0_3px_color-mix(in_srgb,var(--ok)_14%,transparent)]";
  }
  if (kind === "fallback") {
    return "bg-warn shadow-[0_0_0_3px_color-mix(in_srgb,var(--warn)_14%,transparent)]";
  }
  if (["unsupported", "blocked", "drm", "auth"].includes(kind)) {
    return "bg-danger shadow-[0_0_0_3px_color-mix(in_srgb,var(--danger)_14%,transparent)]";
  }
  return "bg-muted shadow-[0_0_0_3px_color-mix(in_srgb,var(--muted)_12%,transparent)]";
}

export function backendLabel(backend: ExtractionBackend): string {
  if (backend === "bluesky") return "Bluesky";
  if (backend === "dailymotion") return "Dailymotion";
  if (backend === "facebook") return "Facebook";
  if (backend === "instagram") return "Instagram";
  if (backend === "kick") return "Kick";
  if (backend === "linkedin") return "LinkedIn";
  if (backend === "reddit") return "Reddit";
  if (backend === "soundcloud") return "SoundCloud";
  if (backend === "tumblr") return "Tumblr";
  if (backend === "twitch") return "Twitch";
  if (backend === "x") return "X";
  if (backend === "browser") return "browser assist";
  if (backend === "ajax") return "player handoff";
  if (backend === "generic") return "page source";
  return "yt-dlp";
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
