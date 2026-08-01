import { ipcRenderer, type IpcRendererEvent } from "electron";

export function invoke(channel: string, ...args: unknown[]) {
  return ipcRenderer.invoke(channel, ...args);
}

export function subscribe(
  channel: string,
  callback: (...args: unknown[]) => void,
) {
  const listener = (_event: IpcRendererEvent, ...args: unknown[]) => {
    callback(...args);
  };
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}
