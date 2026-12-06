// yt-dlp needs a JavaScript runtime for YouTube's challenges. Electron is one:
// with ELECTRON_RUN_AS_NODE set, Fetchlane's own executable runs as Node.js.
// Only yt-dlp's environment carries the variable, so nothing else Fetchlane
// launches (such as a relaunch of the app itself) starts as Node.js.
export function jsRuntimeArgs(): string[] {
  // yt-dlp otherwise prefers its default Deno runtime even when Node is enabled.
  return ["--no-js-runtimes", "--js-runtimes", `node:${process.execPath}`];
}

export function ytdlpEnv(): NodeJS.ProcessEnv {
  return { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
}
