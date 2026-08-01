import { subscribe } from "./ipc";

export const eventsBridge = {
  onJobProgress: (callback: (data: unknown) => void) =>
    subscribe("job://progress", callback),
  onJobState: (callback: (data: unknown) => void) =>
    subscribe("job://state", callback),
  onJobLog: (callback: (data: unknown) => void) =>
    subscribe("job://log", callback),
  onYtdlpStatus: (callback: (data: unknown) => void) =>
    subscribe("ytdlp://status", callback),
  onWindowMaximized: (callback: (data: unknown) => void) =>
    subscribe("window://maximized", callback),
};
