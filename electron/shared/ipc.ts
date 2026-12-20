// The one list of IPC channels between the renderer and the main process.
// The preload exposes exactly these, the main process must handle every
// invoke channel, and both sides are checked against the same payload types.
// Arguments reach the main process as `unknown` and are validated there.
import type { OpenDialogReturnValue } from "electron";
import type { ExtractionResult } from "../extract/types";
import type { HistoryPage } from "../services/db";
import type { RuntimeInfo } from "../services/runtime-info";
import type { StorageCheck } from "../services/storage";
import type { YtdlpUpdateInfo } from "../services/tools";
import type { Job, JobSpec, Progress } from "./job.types";
import type { Preferences } from "./preferences.types";

// Main-process types the renderer may use, so it never imports beyond
// electron/shared.
export type { ExtractionResult } from "../extract/types";
export type { HistoryPage } from "../services/db";
export type {
  DependencyId,
  RuntimeDependencyInfo,
  RuntimeInfo,
  ToolSetup,
} from "../services/runtime-info";
export type { StorageCheck } from "../services/storage";
export type { YtdlpUpdateInfo } from "../services/tools";
export type { ProbeEntry, ProbeFormat, ProbeResult } from "../services/ytdlp";

export type StateEvt = Pick<
  Job,
  "id" | "state" | "error" | "outputFile" | "queuePosition" | "finishedAt"
>;

export interface DialogOptions {
  title?: string;
  defaultPath?: string;
  buttonLabel?: string;
  properties?: Array<"openDirectory" | "createDirectory">;
}

type Call<Args extends unknown[], Result> = { args: Args; result: Result };

export interface InvokeChannels {
  "cancel-probe": Call<[], void>;
  "probe-url": Call<[url: string], ExtractionResult>;
  "load-thumbnail": Call<[url: string], string>;
  "enqueue-many": Call<[specs: JobSpec[], incognito?: boolean], string[]>;
  pause: Call<[id: string], void>;
  "pause-all": Call<[], void>;
  "reorder-queue": Call<[ids: string[]], string[]>;
  "clear-terminal-history": Call<[], number>;
  retry: Call<[id: string], void>;
  resume: Call<[id: string], void>;
  cancel: Call<[id: string], void>;
  remove: Call<[id: string], void>;
  "list-jobs": Call<[], Job[]>;
  "history-page": Call<
    [query: string, offset: number, limit: number],
    HistoryPage
  >;
  "completed-duplicate-counts": Call<[specs: JobSpec[]], number[]>;
  "storage-check": Call<
    [directory: string, requiredBytes?: number | null],
    StorageCheck
  >;
  "clipboard-read-url": Call<[], string | null>;
  "clipboard-write-text": Call<[value: string], void>;
  "get-downloads-dir": Call<[], string>;
  "show-open-dialog": Call<[options: DialogOptions], OpenDialogReturnValue>;
  "open-folder": Call<[path: string], string | null>;
  "open-job-output": Call<[id: string], string | null>;
  "open-job-log": Call<[id: string], string | null>;
  "show-in-folder": Call<[path: string], void>;
  "settings-load": Call<[], Preferences | null>;
  "runtime-info": Call<[], RuntimeInfo>;
  "dependency-update-check": Call<[], YtdlpUpdateInfo>;
  "dependency-update": Call<[], RuntimeInfo>;
  "repair-tools": Call<[], RuntimeInfo>;
  "open-data-folder": Call<[], string | null>;
  "restart-app": Call<[], void>;
  "settings-save": Call<[settings: Preferences], void>;
  "preferences-save": Call<[settings: Preferences], void>;
  "window-minimize": Call<[], void>;
  "window-toggle-maximize": Call<[], boolean>;
  "window-close": Call<[], void>;
  "window-quit-guard-ready": Call<[], void>;
  "window-quit-guard-result": Call<[id: number, allow: boolean], void>;
  "window-is-maximized": Call<[], boolean>;
  "window-platform": Call<[], NodeJS.Platform>;
}

export interface EventChannels {
  "job://added": { jobs: Job[] };
  "job://progress": { id: string; progress: Progress };
  // Incognito jobs are flagged so the main process skips notifying them.
  "job://state": StateEvt & { incognito?: true };
  "job://positions": { positions: Array<[string, number | null]> };
  "job://log": { logs: Array<{ id: string; lines: string[] }> };
  "window://maximized": boolean;
  "window://prepare-quit": number;
  "runtime://info": RuntimeInfo;
}

export type InvokeChannel = keyof InvokeChannels;
export type InvokeArgs<C extends InvokeChannel> = InvokeChannels[C]["args"];
export type InvokeResult<C extends InvokeChannel> = InvokeChannels[C]["result"];

export type EventChannel = keyof EventChannels;
export type EmitEvent = <C extends EventChannel>(
  channel: C,
  data: EventChannels[C],
) => void;
