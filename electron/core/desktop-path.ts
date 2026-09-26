import { spawnSync } from "child_process";
import * as os from "os";
import * as path from "path";

export interface DesktopPathContext {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  readShellPath?: (shell: string) => string | null;
}

const SHELL_TIMEOUT_MS = 3_000;
const MARKER = "__FETCHLANE_PATH__";

// Apps started from Finder or the Dock get launchd's minimal PATH
// (/usr/bin:/bin:/usr/sbin:/sbin) and never read shell startup files, so
// Homebrew, pipx and similar installs of yt-dlp and FFmpeg are invisible.
// Ask the login shell for its PATH, and keep the usual install folders as a
// fallback for when the shell cannot be read.
export function desktopPath(context: DesktopPathContext = {}): string | null {
  const platform = context.platform ?? process.platform;
  const env = context.env ?? process.env;
  if (platform === "win32") return null;

  const homeDir = context.homeDir ?? os.homedir();
  const shell = env.SHELL || (platform === "darwin" ? "/bin/zsh" : "/bin/sh");
  const readShellPath = context.readShellPath ?? loginShellPath;

  const segments = [
    readShellPath(shell),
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

function loginShellPath(shell: string): string | null {
  try {
    const result = spawnSync(
      shell,
      ["-ilc", `printf '%s' "${MARKER}\${PATH}${MARKER}"`],
      {
        encoding: "utf8",
        timeout: SHELL_TIMEOUT_MS,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    // Startup files can print banners, so read only what sits between the
    // markers.
    const match = result.stdout?.match(
      new RegExp(`${MARKER}(.*?)${MARKER}`, "s"),
    );
    return match?.[1] || null;
  } catch (_) {
    return null;
  }
}
