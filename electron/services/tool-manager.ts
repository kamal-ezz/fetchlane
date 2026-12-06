import {
  checkYtdlpUpdate,
  compareVersions,
  installTool,
  type ToolId,
  type ToolPaths,
  type YtdlpUpdateInfo,
} from "./tools";
import {
  checkTools,
  validateToolInstallation,
  type RuntimeDependencyInfo,
  type RuntimeInfo,
  type ToolSetup,
} from "./runtime-info";
import type { YtdlpBin } from "./ytdlp";

// Keeps Fetchlane's tools installed, healthy and current: it installs missing
// tools at startup, repairs broken ones on request, and updates yt-dlp on its
// own once a day while nothing is downloading. Downloads are held and video
// checks wait while a tool is being replaced.

const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const AUTO_UPDATE_TICK_MS = 30 * 60 * 1000;

interface UpdateVersion {
  installed: string | null;
  minimum?: string;
}

export interface ToolManagerOptions {
  paths: ToolPaths;
  ytdlp: YtdlpBin;
  downloads: () => {
    hasRunningDownloads(): boolean;
    setReady(ready: boolean): void;
  } | null;
  publish: (info: RuntimeInfo) => void;
  persistenceError: () => string | null;
  notify: (title: string, body: string) => void;
  // When yt-dlp updates were last looked for, kept across restarts.
  lastUpdateCheck: { get(): number | null; set(at: number): void };
  install?: typeof installTool;
  check?: typeof checkTools;
  checkUpdate?: typeof checkYtdlpUpdate;
  now?: () => number;
}

export class ToolManager {
  private checked: RuntimeDependencyInfo[] | null = null;
  private setup: ToolSetup = {
    installing: null,
    updating: false,
    receivedBytes: 0,
    totalBytes: null,
    error: null,
    updatedTo: null,
  };
  private runtimeCheck: Promise<RuntimeInfo> | null = null;
  private startup: Promise<void> | null = null;
  private busy = false;
  private activeProbes = 0;
  private idle: Promise<void> = Promise.resolve();
  private markIdle: () => void = () => {};
  private timer: NodeJS.Timeout | null = null;
  private checkingForUpdate = false;
  private pendingUpdate: string | null = null;
  private readonly install: typeof installTool;
  private readonly check: typeof checkTools;
  private readonly checkUpdate: typeof checkYtdlpUpdate;
  private readonly now: () => number;

  constructor(private readonly options: ToolManagerOptions) {
    this.install = options.install ?? installTool;
    this.check = options.check ?? checkTools;
    this.checkUpdate = options.checkUpdate ?? checkYtdlpUpdate;
    this.now = options.now ?? Date.now;
  }

  info(): RuntimeInfo {
    const dependencies = this.checked ?? [];
    return {
      dependencies,
      ready:
        dependencies.length > 0 &&
        dependencies.every((item) => item.status === "ready"),
      persistenceError: this.options.persistenceError(),
      setup: this.setup,
    };
  }

  current(): Promise<RuntimeInfo> {
    return this.checked ? Promise.resolve(this.info()) : this.refresh();
  }

  refresh(): Promise<RuntimeInfo> {
    this.runtimeCheck ??= this.check(this.options.ytdlp, this.options.paths)
      .then((dependencies) => {
        this.checked = dependencies;
        const info = this.publish();
        this.options.downloads()?.setReady(info.ready && !this.busy);
        return info;
      })
      .finally(() => {
        this.runtimeCheck = null;
      });
    return this.runtimeCheck;
  }

  // Runs a task that uses the tools, such as a video check, once no tool is
  // being replaced, and keeps updates from starting until it finishes.
  async withTools<T>(task: () => Promise<T>): Promise<T> {
    if (this.startup) await this.startup;
    while (this.busy) await this.idle;
    this.activeProbes++;
    try {
      return await task();
    } finally {
      this.activeProbes--;
    }
  }

  // Installs whatever is missing, then keeps yt-dlp up to date.
  async start(): Promise<void> {
    this.startup = this.prepareTools();
    try {
      await this.startup;
    } finally {
      this.startup = null;
    }
    this.timer = setInterval(() => void this.autoUpdate(), AUTO_UPDATE_TICK_MS);
    this.timer.unref?.();
    await this.autoUpdate();
  }

  private async prepareTools(): Promise<void> {
    const missing = (await this.refresh()).dependencies
      .filter((tool) => tool.status === "missing")
      .map((tool) => tool.id);
    // A failed first-run setup is shown in the app with a retry button.
    if (missing.length) await this.installTools(missing).catch(() => {});
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async repair(): Promise<RuntimeInfo> {
    if (this.startup) await this.startup;
    const broken = this.info()
      .dependencies.filter((tool) => tool.status !== "ready")
      .map((tool) => tool.id);
    return this.installTools(broken.length ? broken : ["ytDlp", "ffmpeg"]);
  }

  checkForUpdate(): Promise<YtdlpUpdateInfo> {
    return this.checkUpdate(this.ytdlpVersion());
  }

  async update(): Promise<RuntimeInfo> {
    if (this.startup) await this.startup;
    const refreshed = await this.installTools(["ytDlp"], {
      installed: this.ytdlpVersion(),
    });
    if (!refreshed.ready)
      throw new Error(
        "The update finished, but a tool failed its health check. Repair it from Settings.",
      );
    return refreshed;
  }

  // Looks for a new yt-dlp once a day and installs it when nothing would be
  // interrupted; otherwise it tries again on a later tick.
  async autoUpdate(): Promise<void> {
    if (this.checkingForUpdate || !this.canAutoUpdate()) return;
    const latest = await this.pendingVersion();
    if (!latest || !this.canAutoUpdate()) return;
    const installed = this.ytdlpVersion();
    if (!installed) return;
    if (compareVersions(latest, installed) <= 0) {
      this.pendingUpdate = null;
      this.options.lastUpdateCheck.set(this.now());
      return;
    }
    const info = await this.installTools(["ytDlp"], {
      installed,
      minimum: latest,
    }).catch(() => null);
    const version = this.ytdlpVersion();
    if (!info?.ready || !version || compareVersions(version, installed) <= 0)
      return;
    if (compareVersions(version, latest) >= 0) {
      this.pendingUpdate = null;
      this.options.lastUpdateCheck.set(this.now());
    }
    this.setSetup({ updatedTo: version });
    this.options.notify(
      "yt-dlp updated",
      `Fetchlane updated yt-dlp to ${version}.`,
    );
  }

  // The newer yt-dlp waiting to be installed, if any. Checks for one at most
  // once a day; a check that fails is retried on a later tick.
  private async pendingVersion(): Promise<string | null> {
    if (this.pendingUpdate) return this.pendingUpdate;
    const lastCheck = this.options.lastUpdateCheck.get();
    if (lastCheck !== null && this.now() - lastCheck < UPDATE_CHECK_INTERVAL_MS)
      return null;
    this.checkingForUpdate = true;
    try {
      const update = await this.checkForUpdate().catch(() => null);
      if (!update) return null;
      this.pendingUpdate = update.available ? update.latestVersion : null;
    } finally {
      this.checkingForUpdate = false;
    }
    if (!this.pendingUpdate) this.options.lastUpdateCheck.set(this.now());
    return this.pendingUpdate;
  }

  private canAutoUpdate(): boolean {
    return !this.startup && !this.busy && this.info().ready && !this.inUse();
  }

  private inUse(): boolean {
    return (
      this.activeProbes > 0 ||
      this.options.ytdlp.isProbing ||
      !!this.options.downloads()?.hasRunningDownloads()
    );
  }

  private ytdlpVersion(): string | null {
    return (
      this.info().dependencies.find((tool) => tool.id === "ytDlp")?.version ??
      null
    );
  }

  private publish(): RuntimeInfo {
    const info = this.info();
    if (this.checked) this.options.publish(info);
    return info;
  }

  private setSetup(next: Partial<ToolSetup>): void {
    this.setup = { ...this.setup, ...next };
    this.publish();
  }

  // Hold downloads and probes until all replacements and health checks finish.
  private async installTools(
    ids: ToolId[],
    update?: UpdateVersion,
  ): Promise<RuntimeInfo> {
    if (this.busy) throw new Error("Fetchlane is already updating its tools.");
    if (this.options.downloads()?.hasRunningDownloads())
      throw new Error("Pause active downloads before updating tools.");
    if (this.activeProbes > 0 || this.options.ytdlp.isProbing)
      throw new Error("Wait for video checks to finish before updating tools.");
    this.busy = true;
    this.idle = new Promise((resolve) => {
      this.markIdle = resolve;
    });
    this.options.downloads()?.setReady(false);
    let ready = false;
    try {
      const failure = await this.installEach(ids, update);
      this.setup = {
        ...this.setup,
        installing: null,
        updating: false,
        error: failure && !update ? describeError(failure) : null,
      };
      const info = await this.refresh();
      ready = info.ready;
      if (failure) throw failure;
      return info;
    } finally {
      this.busy = false;
      this.options.downloads()?.setReady(ready);
      this.markIdle();
    }
  }

  // Installs the tools in turn and returns the error that stopped it, if any.
  private async installEach(
    ids: ToolId[],
    update?: UpdateVersion,
  ): Promise<unknown> {
    try {
      if (this.runtimeCheck) await this.runtimeCheck;
      for (const id of ids) await this.installWithProgress(id, update);
      return null;
    } catch (error) {
      return error;
    }
  }

  private async installWithProgress(
    id: ToolId,
    update?: UpdateVersion,
  ): Promise<void> {
    this.setSetup({
      installing: id,
      updating: !!update,
      receivedBytes: 0,
      totalBytes: null,
      error: null,
      updatedTo: null,
    });
    let lastPublished = 0;
    await this.install(id, this.options.paths, {
      validate: async (paths) => {
        const { version } = await validateToolInstallation(id, paths);
        if (!update) return;
        if (
          !version ||
          (update.installed &&
            compareVersions(version, update.installed) <= 0) ||
          (update.minimum && compareVersions(version, update.minimum) < 0)
        ) {
          throw new Error(
            "The requested yt-dlp update is unavailable from the download source. Try again later.",
          );
        }
      },
      onProgress: ({ receivedBytes, totalBytes }) => {
        this.setup = { ...this.setup, receivedBytes, totalBytes };
        if (this.now() - lastPublished < 250) return;
        lastPublished = this.now();
        this.publish();
      },
    });
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
