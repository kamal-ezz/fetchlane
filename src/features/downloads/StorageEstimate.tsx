import { useEffect, useEffectEvent, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import type { ProbeEntry } from "@/lib/types";
import type { PlaylistChoice } from "./playlist-options";

export interface StorageEstimate {
  folders: Map<string, number>;
  bytes: number;
  unknown: number;
  approximate: boolean;
}

// Flat playlists often provide durations but no stream sizes. These nominal
// rates in megabits per second are advisory, never a reason to block a job.
const rates = {
  audio: 0.192,
  "360": 0.8,
  "480": 1.5,
  "720": 3,
  "1080": 5,
  "1440": 10,
  "2160": 25,
  best: 10,
};

export function estimatePlaylist(
  entries: ProbeEntry[],
  choiceAt: (index: number) => PlaylistChoice,
  outputDir: string,
): StorageEstimate {
  const folders = new Map<string, number>();
  let bytes = 0;
  let unknown = 0;
  let approximate = false;
  entries.forEach((entry, index) => {
    const choice = choiceAt(index);
    if (!choice.selected) return;
    const dir = choice.outputDir || outputDir;
    const rate = choice.mode === "custom" ? null : rates[choice.quality];
    const size =
      entry.sizeBytes ??
      (entry.duration && rate
        ? Math.ceil(entry.duration * rate * 125000)
        : null);
    if (!size || size < 0 || !Number.isSafeInteger(size)) {
      unknown++;
      return;
    }
    if (!entry.sizeBytes) approximate = true;
    bytes += size;
    folders.set(dir, (folders.get(dir) ?? 0) + size);
  });
  return { folders, bytes, unknown, approximate };
}

async function storageWarnings(
  folders: Map<string, number>,
  signal: AbortSignal,
) {
  const messages: string[] = [];
  for (const [dir, bytes] of folders) {
    if (signal.aborted) break;
    if (!dir || !Number.isSafeInteger(bytes)) continue;
    const check = await api.storageCheck(dir, bytes);
    if (!check || check.status === "ready") continue;
    const message =
      check.error === "insufficient-space"
        ? "The estimated size exceeds the free space in this folder."
        : check.message;
    messages.push(folders.size > 1 ? `${dir} — ${message}` : message);
  }
  return messages;
}

export function StorageWarning({ folders }: { folders: Map<string, number> }) {
  const key = JSON.stringify([...folders]);
  const [result, setResult] = useState<{ key: string; messages: string[] }>();
  const check = useEffectEvent(async (signal: AbortSignal) => {
    const messages = await storageWarnings(folders, signal).catch(() => [
      "Could not check free space.",
    ]);
    if (!signal.aborted) setResult({ key, messages });
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: folder and size changes restart the debounce
  useEffect(() => {
    const controller = new AbortController();
    const handle = window.setTimeout(() => void check(controller.signal), 200);
    return () => {
      controller.abort();
      window.clearTimeout(handle);
    };
  }, [key]);
  if (result?.key !== key || !result.messages.length) return null;
  return (
    <div
      role="alert"
      className="mt-2 flex items-start gap-2 break-all rounded-md border border-edge-warn bg-warn/9 p-3 text-compact"
    >
      <AlertTriangle
        size={16}
        className="shrink-0 text-warn"
        aria-hidden="true"
      />
      <div>
        {result.messages.map((message) => (
          <p key={message}>{message}</p>
        ))}
      </div>
    </div>
  );
}

export function PlaylistStorage({ estimate }: { estimate: StorageEstimate }) {
  if (!estimate.bytes && !estimate.unknown) return null;
  return (
    <div className="mt-3 text-compact text-muted">
      {estimate.bytes > 0 && (
        <span>
          Estimated download size · {formatBytes(estimate.bytes)}
          {estimate.approximate && " (based on duration and quality)"}
        </span>
      )}
      {estimate.unknown > 0 && (
        <span>
          {estimate.bytes > 0 && " · "}Size unavailable for {estimate.unknown}{" "}
          selected
        </span>
      )}
      <StorageWarning folders={estimate.folders} />
    </div>
  );
}
