# Fetchlane

Desktop download manager for `yt-dlp`, built with Electron, React, Vite, and
TypeScript.

## Features

- Probe videos and playlists before downloading.
- Fall back to scanning the page, and its embedded players, for HLS, DASH, or
  video file streams when `yt-dlp` does not support a site.
- Batch-import multiple URLs with one preset.
- Queue downloads with configurable concurrency, drag reordering, and searchable history.
- Validate output folders and available disk space before queueing.
- Use presets for video, audio, subtitles, SponsorBlock, and post-processing.
- Group playlists with explicit folders and indexed file templates.
- Track active and finished downloads in one Downloads view, with retention controls and “download again” options.
- Snapshot network behavior per job so later Settings changes do not alter queued work.
- Persist settings, window state, and terminal job history in SQLite.
- Recover interrupted and queued downloads after an app restart.
- Detect FFmpeg availability and provide platform-specific setup guidance.
- Turn common download failures into actionable messages with copyable diagnostics.
- Integrate with native notifications.
- Impersonate Chrome requests through yt-dlp's `curl_cffi` integration.
- Pass proxy settings, retry settings, rate limits, and concurrent fragment
  options through to `yt-dlp`.

## Architecture Notes

- [Extraction architecture](docs/extraction-architecture.md): the `yt-dlp`
  probe pipeline and how its failures are classified.

## Requirements

- Bun for development.
- `yt-dlp[default,curl-cffi]`, `ffmpeg`, and `deno` on your PATH.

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

End-to-end tests build the app, then drive it with Playwright against real
sites (network required; each run uses a throwaway profile and Downloads
folder):

```sh
bun run test:e2e
```

## Package

```sh
bun run dist
```

Build outputs are written to `dist-release.noindex/` (the suffix keeps Spotlight from listing the built app next to the installed one).

## Security

See [SECURITY.md](SECURITY.md) for the security model and private reporting
instructions.

## Data And Privacy

The app stores settings and terminal job history under Electron's `userData`
directory for the current platform. Fetchlane does not store browser sessions
or login cookies.
