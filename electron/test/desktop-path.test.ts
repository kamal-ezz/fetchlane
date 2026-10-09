import { describe, expect, it } from "vitest";
import { desktopPath } from "../core/desktop-path";

const LAUNCHD_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

describe("desktopPath", () => {
  it("puts the login shell's PATH ahead of launchd's minimal one", async () => {
    const result = await desktopPath({
      platform: "darwin",
      env: { PATH: LAUNCHD_PATH, SHELL: "/bin/zsh" },
      homeDir: "/Users/me",
      readShellPath: async () => "/opt/homebrew/bin:/usr/bin:/bin",
    });

    expect(result?.split(":").slice(0, 4)).toEqual([
      "/opt/homebrew/bin",
      "/usr/bin",
      "/bin",
      "/usr/sbin",
    ]);
  });

  it("adds Homebrew's folders when the shell cannot be read", async () => {
    const result = await desktopPath({
      platform: "darwin",
      env: { PATH: LAUNCHD_PATH },
      homeDir: "/Users/me",
      readShellPath: async () => null,
    });

    expect(result?.split(":")).toEqual([
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
      "/opt/homebrew/bin",
      "/opt/homebrew/sbin",
      "/usr/local/bin",
      "/Users/me/.local/bin",
    ]);
  });

  it("asks the user's own shell", async () => {
    let asked: string | null = null;
    await desktopPath({
      platform: "linux",
      env: { PATH: "", SHELL: "/usr/bin/fish" },
      homeDir: "/home/me",
      readShellPath: async (shell) => {
        asked = shell;
        return null;
      },
    });

    expect(asked).toBe("/usr/bin/fish");
  });

  it("leaves Windows alone", async () => {
    expect(
      await desktopPath({ platform: "win32", env: { PATH: "C:\\bin" } }),
    ).toBe(null);
  });
});
