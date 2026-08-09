# Fetchlane

Desktop download manager for `yt-dlp`, built with Electron, React, Vite, and
TypeScript.

## Features

- Probe videos and playlists before downloading.
- Batch-import multiple URLs with one preset.
- Queue downloads with configurable concurrency, drag reordering, and searchable history.
- Validate output folders and available disk space before queueing.
- Use presets for video, audio, subtitles, SponsorBlock, and post-processing.
- Group playlists with explicit folders and indexed file templates.
- Keep a separate, filterable History view with retention controls and “download again” options.
- Snapshot network behavior per job so later Settings changes do not alter queued work.
- Persist settings, window state, and terminal job history in SQLite.
- Recover interrupted and queued downloads after an app restart.
- Requires system-installed `yt-dlp` and `ffmpeg` available on `PATH`.
- Detect FFmpeg availability and provide platform-specific setup guidance.
- Turn common download failures into actionable messages with copyable diagnostics.
- Integrate with native notifications and tray controls.
- Use cookies from Fetchlane's built-in browser for sites that require login.
- Pass proxy settings, retry settings, rate limits, and concurrent fragment
  options through to `yt-dlp`.

## Architecture Notes

- [Extraction architecture](docs/extraction-architecture.md): the ordered
  `yt-dlp`, AJAX embed, generic manifest, and browser-assisted probe pipeline.

## Requirements

- Bun for development.
- `yt-dlp` and `ffmpeg` on your PATH. Fetchlane shows a clear startup error if either is missing.

## Develop

```sh
bun install
bun run dev
```

## Check

```sh
bun run check
bun run test
bun run build
```

## Package

```sh
bun run dist
```

Build outputs are written to `dist-release/`.

## Security

See [SECURITY.md](SECURITY.md) for the security model and private reporting
instructions.

## Data And Privacy

The app stores settings, terminal job history, and the built-in browser session
under Electron's `userData` directory for the current platform. When a matching
site needs authentication, Fetchlane writes the built-in browser's cookies to a
restricted temporary cookie file for `yt-dlp`. Temporary cookie files are
removed during normal shutdown, and stale files from an interrupted run are
purged on the next launch. Saved browser data can be cleared in Settings.

Fetchlane uses the system-installed `yt-dlp`; install and update it with your
platform's package manager.
