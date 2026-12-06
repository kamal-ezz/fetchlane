import type { ElectronAPI } from "../../electron/preload";

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}

export const api: ElectronAPI =
  window.electronAPI ??
  new Proxy({} as ElectronAPI, {
    get: (_target, prop) => () => {
      throw new Error(
        `Fetchlane's desktop bridge is not available (window.electronAPI is missing; called "${String(prop)}"). ` +
          "This page only works inside the Fetchlane desktop window — run `bun run dev` and use the Electron app, not a browser tab.",
      );
    },
  });

export type { StateEvt } from "@shared/ipc";
