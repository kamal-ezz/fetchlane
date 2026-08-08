import { invoke } from "./ipc";

export const settingsBridge = {
  clearBuiltinBrowserData: () => invoke("clear-builtin-browser-data"),
  getDownloadsDir: () => invoke("get-downloads-dir"),
  showOpenDialog: (options: unknown) => invoke("show-open-dialog", options),
  openPath: (path: string) => invoke("open-path", path),
  showInFolder: (path: string) => invoke("show-in-folder", path),
  settingsLoad: () => invoke("settings-load"),
  settingsSave: (value: unknown) => invoke("settings-save", value),
  presetsLoad: () => invoke("presets-load"),
  presetsSave: (value: unknown) => invoke("presets-save", value),
  preferencesSave: (settings: unknown, presets: unknown) =>
    invoke("preferences-save", settings, presets),
  setDesktopNotifications: (enabled: boolean) =>
    invoke("set-desktop-notifications", enabled),
};
