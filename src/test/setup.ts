import { cleanup, configure } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// findBy* waits 1s by default, which a loaded machine can miss.
configure({ asyncUtilTimeout: 5_000 });

if (typeof window !== "undefined" && !("PointerEvent" in window)) {
  class JsdomPointerEvent extends MouseEvent {
    readonly pointerId: number;
    readonly pointerType: string;
    readonly isPrimary: boolean;

    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 1;
      this.pointerType = params.pointerType ?? "mouse";
      this.isPrimary = params.isPrimary ?? true;
    }
  }

  (window as Window & { PointerEvent: typeof PointerEvent }).PointerEvent =
    JsdomPointerEvent as unknown as typeof PointerEvent;
}

if (typeof window !== "undefined") {
  const defaults: Record<string, unknown> = {
    listJobs: [],
    completedDuplicateCounts: [],
    historyPage: { jobs: [], total: 0, matched: 0 },
    runtimeInfo: { dependencies: [], ready: true, persistenceError: null },
    settingsLoad: null,
    getDownloadsDir: "/tmp",
    windowPlatform: "linux",
    windowIsMaximized: false,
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
