import { spawn, type ChildProcess, type SpawnOptions } from "child_process";

export type TerminationSignal = "SIGTERM" | "SIGKILL";

const usesProcessGroups = () => process.platform !== "win32";

export function spawnInOwnGroup(
  command: string,
  args: string[],
  options: SpawnOptions,
): ChildProcess {
  return spawn(command, args, { ...options, detached: usesProcessGroups() });
}

export function terminateProcessTree(
  proc: ChildProcess,
  signal: TerminationSignal,
): void {
  const pid = proc.pid;
  if (pid === undefined || proc.exitCode !== null || proc.signalCode !== null) {
    return;
  }

  if (!usesProcessGroups()) {
    const args = ["/pid", String(pid), "/T"];
    if (signal === "SIGKILL") args.push("/F");
    spawn("taskkill", args, { stdio: "ignore", windowsHide: true });
    return;
  }

  try {
    process.kill(-pid, signal);
  } catch {
    proc.kill(signal);
  }
}
