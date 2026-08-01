import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

if (typeof window !== "undefined") {
  const defaults: Record<string, unknown> = {
    listJobs: [],
    settingsLoad: null,
    presetsLoad: null,
    getDownloadsDir: "/tmp",
    windowPlatform: "linux",
    windowIsMaximized: false,
    ytdlpStatus: {
      info: null,
      phase: "ready",
      latestKnown: null,
      updateAvailable: false,
      updateSupported: true,
      message: "Ready",
      error: null,
      checkedAt: Date.now(),
    },
  };

  const target: Record<string, unknown> = {};
  const electronAPI = new Proxy(target, {
    get(object, property: string | symbol) {
      if (typeof property === "symbol") return Reflect.get(object, property);
      if (!(property in object)) {
        object[property] = property.startsWith("on")
          ? vi.fn(() => () => undefined)
          : vi.fn(() => Promise.resolve(defaults[property]));
      }
      return object[property];
    },
  });

  Object.defineProperty(window, "electronAPI", {
    configurable: true,
    value: electronAPI,
  });
}

afterEach(() => {
  if (typeof document !== "undefined") cleanup();
  vi.clearAllMocks();
  if (typeof localStorage !== "undefined") localStorage.clear();
});
