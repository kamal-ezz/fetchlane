import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  tray: {
    on: vi.fn(),
    setToolTip: vi.fn(),
    setContextMenu: vi.fn(),
    destroy: vi.fn(),
  },
  start: vi.fn(() => 7),
  stop: vi.fn(),
  menu: vi.fn((template) => template),
}));
vi.mock("electron", () => ({
  Menu: { buildFromTemplate: mocks.menu },
  nativeImage: { createFromPath: () => ({ resize: () => "icon" }) },
  powerSaveBlocker: { start: mocks.start, stop: mocks.stop },
  Tray: class {
    on = mocks.tray.on;
    setToolTip = mocks.tray.setToolTip;
    setContextMenu = mocks.tray.setContextMenu;
    destroy = mocks.tray.destroy;
  },
}));
import { BackgroundController } from "../app/background";
import type { Manager } from "../services/manager";
import type { Job } from "../shared/job.types";
let jobs: Job[];
const show = vi.fn();
const quit = vi.fn();
const pauseAll = vi.fn();
const resume = vi.fn();
function controller() {
  return new BackgroundController({
    iconPath: "icon.png",
    manager: {
      listActiveJobs: () => jobs,
      pauseAll,
      resume,
    } as unknown as Manager,
    show,
    quit,
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  jobs = [];
});
describe("background operation", () => {
  it("blocks suspension only during running jobs and releases on pause, preference changes, and shutdown", () => {
    const background = controller();
    background.configure(false, true);
    expect(mocks.start).not.toHaveBeenCalled();
    jobs = [{ state: "running" }] as Job[];
    background.refresh();
    background.refresh();
    expect(mocks.start).toHaveBeenCalledExactlyOnceWith(
      "prevent-app-suspension",
    );
    jobs = [{ state: "paused" }] as Job[];
    background.refresh();
    expect(mocks.stop).toHaveBeenCalledWith(7);
    jobs = [{ state: "running" }] as Job[];
    background.configure(false, false);
    expect(mocks.start).toHaveBeenCalledTimes(1);
    background.configure(false, true);
    expect(mocks.start).toHaveBeenCalledTimes(2);
    background.dispose();
    expect(mocks.stop).toHaveBeenCalledTimes(2);
  });
  it("provides reopen, pause, resume, and quit actions and restores the window when disabled", () => {
    jobs = [
      { id: "paused", state: "paused" },
      { id: "queued", state: "queued" },
    ] as Job[];
    const background = controller();
    background.configure(true, true);
    expect(background.enabled).toBe(true);
    const menu = mocks.menu.mock.lastCall![0];
    menu
      .find((item: { label?: string }) => item.label === "Open Fetchlane")
      .click();
    menu.find((item: { label?: string }) => item.label === "Pause all").click();
    menu
      .find((item: { label?: string }) => item.label === "Resume paused")
      .click();
    menu
      .find((item: { label?: string }) => item.label === "Quit Fetchlane")
      .click();
    expect(show).toHaveBeenCalledOnce();
    expect(pauseAll).toHaveBeenCalledOnce();
    expect(resume).toHaveBeenCalledWith("paused");
    expect(quit).toHaveBeenCalledOnce();
    background.configure(false, true);
    expect(background.enabled).toBe(false);
    expect(mocks.tray.destroy).toHaveBeenCalledOnce();
    expect(show).toHaveBeenCalledTimes(2);
  });
});
