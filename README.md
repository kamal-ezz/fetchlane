# Fetchlane

Desktop download manager for `yt-dlp`, built with Electron, React, Vite, and
TypeScript.

## Features

- Probe videos and playlists before downloading.
- Batch-import multiple URLs with one preset.
- Queue downloads with configurable concurrency, drag reordering, and searchable history.
- Validate output folders and available disk space before queueing.
- Use presets for video, audio, subtitles, SponsorBlock, and post-processing.
- Remember recently used presets per site and group playlists with explicit folder and indexed file templates.
- Keep a separate, filterable History view with retention controls and “download again” options.
- Snapshot network behavior per job so later Settings changes do not alter queued work.
- Persist settings, window state, and terminal job history in SQLite.
- Recover interrupted and queued downloads after an app restart.
- Manage a verified `yt-dlp` binary automatically, or point to a custom one.
- Detect FFmpeg availability and provide platform-specific setup guidance.
- Turn common download failures into actionable messages with copyable diagnostics.
- Integrate with native notifications, clipboard URL suggestions, and tray controls.
- Pass browser cookies, proxy settings, retry settings, rate limits, download
  archives, and concurrent fragment options through to `yt-dlp`.

## Architecture Notes

- [Extraction architecture](docs/extraction-architecture.md): roadmap for
  extending Fetchlane beyond native `yt-dlp` support with generic manifest,
  browser-assisted, and adapter-based extraction layers.

## Requirements

- Node.js and pnpm for development.
- `ffmpeg` on your PATH for formats or presets that require merging,
  extraction, embedding thumbnails, recoding, or chapter splitting.
- A local browser profile if you enable "cookies from browser".

## Develop

```sh
pnpm install
pnpm dev
```

## Check

```sh
pnpm check
pnpm test
pnpm build
```

## Package

```sh
pnpm dist
```

Build outputs are written to `dist-release/`.

## Security

See [SECURITY.md](SECURITY.md) for the security model and private reporting
instructions.

## Data And Privacy

The app stores settings and terminal job history under Electron's `userData`
directory for the current platform. Browser cookies are not stored by this app;
when enabled, the selected browser name is passed to `yt-dlp` via
`--cookies-from-browser`.

Managed `yt-dlp` downloads are fetched from the official GitHub releases and
checked against the release `SHA2-256SUMS` file before being installed.
