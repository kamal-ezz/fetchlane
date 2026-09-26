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

### macOS setup

Don't use Homebrew's `yt-dlp`: it ships without `curl_cffi`, and Fetchlane
refuses to start without it. If you have it, uninstall it first; Homebrew also
removes FFmpeg if it was only installed for `yt-dlp`, so the install below
brings it back.

```sh
brew uninstall yt-dlp   # only if installed
brew install ffmpeg deno uv
uv tool install "yt-dlp[default,curl-cffi]"
```

Update yt-dlp later with `uv tool upgrade yt-dlp`.

Check that impersonation is available (Chrome targets should not say
`unavailable`):

```sh
yt-dlp --list-impersonate-targets
```

Fetchlane reads your login shell's PATH at startup, so tools that work in
your terminal are found when it is opened from Finder or the Dock.

The app is not signed, so macOS blocks the first launch. Right-click it in
Applications and choose Open, or run:

```sh
xattr -dr com.apple.quarantine /Applications/Fetchlane.app
```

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

Build outputs are written to `dist-release/`.

## Security

See [SECURITY.md](SECURITY.md) for the security model and private reporting
instructions.

## Data And Privacy

The app stores settings and terminal job history under Electron's `userData`
directory for the current platform. Fetchlane does not store browser sessions
or login cookies.
