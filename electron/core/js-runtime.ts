import * as os from "os";
import * as path from "path";
import {
  findExecutableOnPath,
  type ExecutableLookupContext,
} from "./process-utils";

export interface DenoLookupContext extends ExecutableLookupContext {
  homeDir?: string;
}

// Deno's installer puts it in ~/.deno/bin and adds that to PATH only from
// shell startup files, which a desktop-launched app never reads. Without it
// yt-dlp cannot solve YouTube's JS challenges.
export function findDeno(context: DenoLookupContext = {}): string | null {
  const onPath = findExecutableOnPath("deno", context);
  if (onPath) return onPath;
  const platform = context.platform ?? process.platform;
  const env = context.env ?? process.env;
  const homeDir = context.homeDir ?? os.homedir();
  const directories = [
    env.DENO_INSTALL ? path.join(env.DENO_INSTALL, "bin") : null,
    path.join(homeDir, ".deno", "bin"),
  ].filter((directory): directory is string => Boolean(directory));
  return findExecutableOnPath("deno", {
    platform,
    env: { ...env, PATH: directories.join(platform === "win32" ? ";" : ":") },
  });
}

export function jsRuntimeArgs(denoPath: string | null): string[] {
  return denoPath ? ["--js-runtimes", `deno:${denoPath}`] : [];
}
