import { subscribe } from "./ipc";

export const eventsBridge = {
  onJobsAdded: (callback: (data: unknown) => void) =>
    subscribe("job://added", callback),
  onJobProgress: (callback: (data: unknown) => void) =>
    subscribe("job://progress", callback),
  onJobState: (callback: (data: unknown) => void) =>
    subscribe("job://state", callback),
  onJobPositions: (callback: (data: unknown) => void) =>
    subscribe("job://positions", callback),
  onJobLog: (callback: (data: unknown) => void) =>
    subscribe("job://log", callback),
  onWindowMaximized: (callback: (data: unknown) => void) =>
    subscribe("window://maximized", callback),
};
