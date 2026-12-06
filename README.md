# Fetchlane

Desktop download manager for `yt-dlp`, built with Electron, React, and TypeScript.

- Queue links from the clipboard or in batches. Pick a quality preset or an exact format.
- Use **Settings → General → Browser sign-in** for videos your account can access.
- Scan pages for HLS, DASH, or direct video when yt-dlp finds no source.
- Reorder, pause, and resume downloads. Interrupted jobs resume on launch. Downloads can run in the tray and keep the system awake.
- Search finished downloads. Removing a history entry keeps the file on disk.

## Setup

On first launch, Fetchlane downloads and verifies yt-dlp and FFmpeg (100–250 MB). New profiles use `~/.fetchlane`, and upgrades keep the existing profile. Fetchlane checks daily for yt-dlp updates and installs them while idle. Use **Settings → Dependencies** to check versions, update, or repair tools.

Downloads come from [yt-dlp releases](https://github.com/yt-dlp/yt-dlp/releases), [yt-dlp FFmpeg builds](https://github.com/yt-dlp/FFmpeg-Builds) (Windows and Linux), and [Martin Riedl’s FFmpeg builds](https://ffmpeg.martin-riedl.de/) (macOS). Linux needs `tar` and `xz` to unpack FFmpeg.

If Gatekeeper blocks a trusted local macOS build, run `xattr -dr com.apple.quarantine /Applications/Fetchlane.app`.

## Develop

Use Node.js 22.12+ and the Bun version in `package.json`.

```sh
bun install
bun run dev
bun run check
bun run test
bun run test:e2e
```

Desktop tests need a display or Xvfb on Linux. Use `bun run profile:memory` to profile the production app.

## Package

Run `bun run dist` to build into `dist-release.noindex/`. To smoke-test an unpacked build on macOS or Linux, run the following commands.

```sh
bun run build
bun run electron-builder --dir
FETCHLANE_TEST_PACKAGE=1 bun run playwright test desktop.packaged.e2e.ts
```

In PowerShell, set `$env:FETCHLANE_TEST_PACKAGE = "1"` before running Playwright.

[Extraction architecture](docs/extraction-architecture.md)
