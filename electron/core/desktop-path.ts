import * as os from "os";
import * as path from "path";
import { spawnAndCapture } from "./process-utils";

export interface DesktopPathContext {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  readShellPath?: (shell: string) => Promise<string | null>;
}

const SHELL_TIMEOUT_MS = 3_000;
const SHELL_OUTPUT_MAX_BYTES = 64 * 1024;
const MARKER = "__FETCHLANE_PATH__";

// Apps started from Finder or the Dock get launchd's minimal PATH
// (/usr/bin:/bin:/usr/sbin:/sbin) and never read shell startup files, so
// Homebrew, pipx and similar installs of yt-dlp and FFmpeg are invisible.
// Ask the login shell for its PATH, and keep the usual install folders as a
// fallback for when the shell cannot be read.
export async function desktopPath(
  context: DesktopPathContext = {},
): Promise<string | null> {
  const platform = context.platform ?? process.platform;
  const env = context.env ?? process.env;
  if (platform === "win32") return null;

  const homeDir = context.homeDir ?? os.homedir();
  const shell = env.SHELL || (platform === "darwin" ? "/bin/zsh" : "/bin/sh");
  const readShellPath = context.readShellPath ?? loginShellPath;

  const segments = [
    await readShellPath(shell),
    env.PATH,
    ...fallbackDirectories(platform, homeDir),
  ].flatMap((value) => (value ? value.split(":") : []));

  return [...new Set(segments.filter(Boolean))].join(":");
}

function fallbackDirectories(
  platform: NodeJS.Platform,
  homeDir: string,
): string[] {
  const common = ["/usr/local/bin", path.join(homeDir, ".local", "bin")];
  return platform === "darwin"
    ? ["/opt/homebrew/bin", "/opt/homebrew/sbin", ...common]
    : common;
}

// Shell startup files can take seconds (nvm, oh-my-zsh), so this runs in the
// background instead of blocking the main process while the app starts.
async function loginShellPath(shell: string): Promise<string | null> {
  const result = await spawnAndCapture(
    shell,
    ["-ilc", `printf '%s' "${MARKER}\${PATH}${MARKER}"`],
    { timeoutMs: SHELL_TIMEOUT_MS, maxBytes: SHELL_OUTPUT_MAX_BYTES },
  );
  // Startup files can print banners, so read only what sits between the
  // markers.
  const match = result.stdout.match(new RegExp(`${MARKER}(.*?)${MARKER}`, "s"));
  return match?.[1] || null;
}
