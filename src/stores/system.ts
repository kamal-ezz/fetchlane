import { api, events } from "@/lib/api";
import type { YtdlpStatus } from "@/lib/types";
import { createStore } from "@/stores/store";

export const platform = createStore<NodeJS.Platform | null>(null);

export const ytdlpStatus = createStore<YtdlpStatus>({
  info: null,
  phase: "idle",
  latestKnown: null,
  updateAvailable: false,
  updateSupported: true,
  message: "Loading yt-dlp status…",
  error: null,
  checkedAt: null,
});

let initPromise: Promise<void> | null = null;

export function initYtdlpStatus(): Promise<void> {
  if (!initPromise) {
    initPromise = initialize().catch((error: unknown) => {
      initPromise = null;
      throw error;
    });
  }
  return initPromise;
}

async function initialize(): Promise<void> {
  ytdlpStatus.set(await api.ytdlpStatus());
  await events.onYtdlpStatus((next) => ytdlpStatus.set(next));
}
