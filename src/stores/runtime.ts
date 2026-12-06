import { api } from "@/lib/api";
import type { RuntimeInfo, ToolSetup, YtdlpUpdateInfo } from "@/lib/types";
import { formatBytes } from "@/lib/format";
import { createStore } from "./store";
import { errorMessage } from "@/lib/errors";

export const runtime = createStore<RuntimeInfo | null>(null);

let listening = false;
// The main process pushes every change, including setup progress.
export async function initRuntime(): Promise<void> {
  if (!listening) {
    listening = true;
    api.onRuntimeInfo((info) => runtime.replace(info));
  }
  const info = await api.runtimeInfo();
  if (!runtime.getState()) runtime.replace(info);
}

type DependencyAction = "repair" | "check-update" | "update";
interface DependencyActions {
  busy: DependencyAction | null;
  update: YtdlpUpdateInfo | null;
  error: string | null;
  message: string | null;
}

export const dependencyActions = createStore<DependencyActions>({
  busy: null,
  update: null,
  error: null,
  message: null,
});

async function runDependencyAction(
  action: DependencyAction,
  operation: () => Promise<Partial<DependencyActions>>,
): Promise<void> {
  if (dependencyActions.getState().busy) return;
  dependencyActions.replace((state) => ({
    ...state,
    busy: action,
    error: null,
    message: null,
  }));
  try {
    const result = await operation();
    dependencyActions.replace((state) => ({ ...state, ...result }));
  } catch (cause) {
    dependencyActions.replace((state) => ({
      ...state,
      error: errorMessage(cause),
    }));
  } finally {
    dependencyActions.replace((state) => ({ ...state, busy: null }));
  }
}

export function repairTools(): Promise<void> {
  return runDependencyAction("repair", async () => {
    runtime.replace(await api.repairTools());
    return { update: null };
  });
}

export function checkForDependencyUpdates(): Promise<void> {
  return runDependencyAction("check-update", async () => ({
    update: await api.checkDependencyUpdate(),
  }));
}

export function installDependencyUpdate(): Promise<void> {
  return runDependencyAction("update", async () => {
    runtime.replace(await api.updateDependency());
    return { update: null, message: "yt-dlp is up to date." };
  });
}

export function setupProgressLabel(setup: ToolSetup): string {
  if (!setup.installing) return "Preparing tools…";
  const name = setup.installing === "ffmpeg" ? "FFmpeg" : "yt-dlp";
  const received = formatBytes(setup.receivedBytes);
  return setup.totalBytes
    ? `Downloading ${name}… ${received} of ${formatBytes(setup.totalBytes)}`
    : `Downloading ${name}… ${received}`;
}
