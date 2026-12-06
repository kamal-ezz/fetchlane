import { Menu, nativeImage, powerSaveBlocker, Tray } from "electron";
import type { Manager } from "../services/manager";
import type { Job } from "../shared/job.types";

export class BackgroundController {
  private tray: Tray | null = null;
  private blocker: number | null = null;
  private keepAwake = true;

  constructor(
    private readonly options: {
      iconPath: string;
      manager: Manager;
      show: () => void;
      quit: () => void;
    },
  ) {}

  get enabled(): boolean {
    return this.tray !== null;
  }

  configure(background: boolean, preventSleep: boolean): void {
    this.keepAwake = preventSleep;
    if (background) this.addTray();
    if (!background) this.removeTray();
    this.refresh();
  }

  private addTray(): void {
    if (this.tray) return;
    const icon = nativeImage
      .createFromPath(this.options.iconPath)
      .resize({ width: 18, height: 18 });
    this.tray = new Tray(icon);
    this.tray.on("click", this.options.show);
    this.tray.on("double-click", this.options.show);
  }

  // Without a tray the window is the only way back in, so it is shown.
  private removeTray(): void {
    if (!this.tray) return;
    this.tray.destroy();
    this.tray = null;
    this.options.show();
  }

  refresh(): void {
    const jobs = this.options.manager.listActiveJobs();
    const running = jobs.filter(
      (job) => job.state === "running" || job.state === "pausing",
    ).length;
    if (running > 0 && this.keepAwake && this.blocker === null)
      this.blocker = powerSaveBlocker.start("prevent-app-suspension");
    if ((!running || !this.keepAwake) && this.blocker !== null) {
      powerSaveBlocker.stop(this.blocker);
      this.blocker = null;
    }
    this.tray?.setToolTip(
      `Fetchlane · ${running} running · ${jobs.length} unfinished`,
    );
    this.tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Open Fetchlane", click: this.options.show },
        {
          label: `${running} running · ${jobs.length} unfinished`,
          enabled: false,
        },
        { type: "separator" },
        {
          label: "Pause all",
          enabled: jobs.some(
            (job) => job.state === "running" || job.state === "queued",
          ),
          click: () => this.options.manager.pauseAll(),
        },
        {
          label: "Resume paused",
          enabled: jobs.some((job) => job.state === "paused"),
          click: () => this.resumePaused(jobs),
        },
        { type: "separator" },
        { label: "Quit Fetchlane", click: this.options.quit },
      ]),
    );
  }

  // Jobs are live, so this checks each one's state at click time.
  private resumePaused(jobs: readonly Job[]): void {
    for (const job of jobs)
      if (job.state === "paused") this.options.manager.resume(job.id);
  }

  dispose(): void {
    this.tray?.destroy();
    this.tray = null;
    if (this.blocker !== null) powerSaveBlocker.stop(this.blocker);
    this.blocker = null;
  }
}
