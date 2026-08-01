import { contextBridge } from "electron";
import { downloadsBridge } from "./preload/downloads";
import { eventsBridge } from "./preload/events";
import { settingsBridge } from "./preload/settings";
import { windowBridge } from "./preload/window";

contextBridge.exposeInMainWorld("electronAPI", {
  ...downloadsBridge,
  ...settingsBridge,
  ...windowBridge,
  ...eventsBridge,
});
