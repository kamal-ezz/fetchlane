import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { initRuntime } from "@/stores/runtime";
import { initJobs } from "@/stores/jobs";
import { initSettings } from "@/stores/settings";
import { errorMessage } from "@/lib/errors";

function detectRendererPlatform(): NodeJS.Platform {
  const identity = `${navigator.platform} ${navigator.userAgent}`.toLowerCase();
  if (identity.includes("mac")) return "darwin";
  if (identity.includes("win")) return "win32";
  return "linux";
}

interface Startup {
  // Set when the component unmounts before startup finishes.
  cancelled: boolean;
  unlisten?: () => void;
}

interface WindowView {
  setPlatform: (platform: NodeJS.Platform) => void;
  setIsMaximized: (maximized: boolean) => void;
  setStartupError: (message: string) => void;
}

// Loads the window state and the stores, then follows maximize changes.
async function startWindow(startup: Startup, view: WindowView): Promise<void> {
  try {
    const [platform, maximized] = await Promise.all([
      api.windowPlatform(),
      api.windowIsMaximized(),
      initSettings(),
      initJobs(),
      initRuntime(),
    ]);
    if (startup.cancelled) return;
    view.setPlatform(platform);
    view.setIsMaximized(maximized);
    startup.unlisten = api.onWindowMaximized(view.setIsMaximized);
  } catch (error) {
    if (!startup.cancelled) view.setStartupError(errorMessage(error));
  }
}

export function useDesktopWindow() {
  const [isMaximized, setIsMaximized] = useState(false);
  const [platform, setPlatform] = useState<NodeJS.Platform>(
    detectRendererPlatform,
  );
  const [startupError, setStartupError] = useState<string | null>(null);

  useEffect(() => {
    const startup: Startup = { cancelled: false };
    void startWindow(startup, { setPlatform, setIsMaximized, setStartupError });
    return () => {
      startup.cancelled = true;
      startup.unlisten?.();
    };
  }, []);

  return { isMaximized, platform, startupError };
}
