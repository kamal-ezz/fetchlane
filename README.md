# Fetchlane

Desktop download manager for `yt-dlp`, built with Electron, React, Vite, and
TypeScript.

## Features

- Probe videos and playlists before downloading.
- Queue downloads with configurable concurrency.
- Use presets for video, audio, subtitles, SponsorBlock, and post-processing.
- Persist settings, window state, and terminal job history in SQLite.
- Manage a verified `yt-dlp` binary automatically, or point to a custom one.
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

## Data And Privacy

The app stores settings and terminal job history under Electron's `userData`
directory for the current platform. Browser cookies are not stored by this app;
when enabled, the selected browser name is passed to `yt-dlp` via
`--cookies-from-browser`.

Managed `yt-dlp` downloads are fetched from the official GitHub releases and
checked against the release `SHA2-256SUMS` file before being installed.
