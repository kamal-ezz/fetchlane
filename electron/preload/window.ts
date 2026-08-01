import { invoke } from "./ipc";

export const windowBridge = {
  clipboardWriteText: (value: string) => invoke("clipboard-write-text", value),
  windowMinimize: () => invoke("window-minimize"),
  windowToggleMaximize: () => invoke("window-toggle-maximize"),
  windowClose: () => invoke("window-close"),
  windowIsMaximized: () => invoke("window-is-maximized"),
  windowPlatform: () => invoke("window-platform"),
};
