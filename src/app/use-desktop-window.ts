import { useEffect, useState } from "react";
import { api, events, type UnlistenFn } from "@/lib/api";
import { refreshRuntime } from "@/stores/runtime";
import { initJobs } from "@/stores/jobs";
import { initSettings } from "@/stores/settings";
import { errorMessage } from "@/lib/errors";

interface DesktopWindowState {
  isMaximized: boolean;
  platform: NodeJS.Platform;
  startupError: string | null;
}

export function detectRendererPlatform(): NodeJS.Platform {
  const identity = `${navigator.platform} ${navigator.userAgent}`.toLowerCase();
  if (identity.includes("mac")) return "darwin";
  if (identity.includes("win")) return "win32";
  return "linux";
}

export function useDesktopWindow(): DesktopWindowState {
  const [isMaximized, setIsMaximized] = useState(false);
  const [platform, setPlatform] = useState<NodeJS.Platform>(
    detectRendererPlatform,
  );
  const [startupError, setStartupError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let unlisten: UnlistenFn | undefined;

    void (async () => {
      const [nextPlatform, nextMaximized] = await Promise.all([
        api.windowPlatform(),
        api.windowIsMaximized(),
        initSettings(),
        initJobs(),
        refreshRuntime(),
      ]);
      if (cancelled) return;
      setPlatform(nextPlatform);
      setIsMaximized(nextMaximized);
      unlisten = events.onMaximized(setIsMaximized);
    })().catch((error: unknown) => {
      if (!cancelled) setStartupError(errorMessage(error));
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  return { isMaximized, platform, startupError };
}
