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
- Recover missing dependencies in an in-app setup screen, with executable selection and rechecking.
- Warn when the database is unavailable, with data-folder and restart recovery actions.
- Search and page finished history in SQLite without loading it all into the renderer.
- Select downloads to retry failures, cancel active jobs, or remove finished history.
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

### Linux setup (Arch and derivatives)

Arch's `yt-dlp` package doesn't bundle `curl_cffi`, and `python-curl-cffi` is
not in the official repos. Install yt-dlp with `pipx` instead, and don't also
install it through pacman.

```sh
sudo pacman -S ffmpeg deno python-pipx
pipx install "yt-dlp[default,curl-cffi]"
```

Update yt-dlp later with `pipx upgrade yt-dlp`, and check impersonation with
`yt-dlp --list-impersonate-targets`. pipx installs to `~/.local/bin`; make sure
that directory is on your login PATH so desktop-launched Fetchlane can find it.

### Fedora setup

Enable RPM Fusion Free to install the full FFmpeg build, then install `pipx`.
Fedora's `yt-dlp` package may not include `curl_cffi`, so install yt-dlp with
`pipx` and the required extra instead.

```sh
sudo dnf install "https://mirrors.rpmfusion.org/free/fedora/rpmfusion-free-release-$(rpm -E %fedora).noarch.rpm"
```

Fedora's `ffmpeg-free` package is codec-limited and conflicts with RPM Fusion's
full `ffmpeg` package. If `ffmpeg-free` is already installed, replace it after
enabling RPM Fusion and before installing the packages below:

```sh
sudo dnf swap ffmpeg-free ffmpeg --allowerasing
```

Review DNF's proposed transaction before confirming; it may remove conflicting
FFmpeg packages. Don't run `sudo dnf install ffmpeg-free` when RPM Fusion's
`ffmpeg` is installed: DNF cannot install both builds side by side. If you
intentionally want Fedora's codec-limited build, use DNF to switch packages
and review the transaction before confirming.

Install FFmpeg and `pipx`, then install yt-dlp with the required `curl_cffi`
extra.

```sh
sudo dnf install ffmpeg pipx
pipx install "yt-dlp[default,curl-cffi]"
pipx ensurepath
```

If Fedora's `yt-dlp` package is already installed, remove it with
`sudo dnf remove yt-dlp` so it doesn't take precedence over the `pipx` install.

Install Deno with its official installer:

```sh
curl -fsSL https://deno.land/install.sh | sh
```

Open a new terminal (or log out and back in) so the updated PATH is available,
then check impersonation support:

```sh
yt-dlp --list-impersonate-targets
```

Chrome targets should not say `unavailable`. Update yt-dlp later with
`pipx upgrade yt-dlp`. Make sure `~/.local/bin` is on your login PATH so
desktop-launched Fetchlane can find yt-dlp.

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

Deterministic desktop tests exercise setup, recovery, pagination, bulk actions,
and settings with a temporary profile and SQLite database. They need a desktop
display (or Xvfb on Linux), but no external site or media tools:

```sh
bun run test:e2e:offline
```

The live YouTube test checks format selection and merging (network and media
tools required; each run uses a throwaway profile and Downloads folder):

```sh
bun run test:e2e:live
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

## Dependency Setup

If a required tool is missing or cannot run, Fetchlane holds the queue and
shows setup instructions without closing. Install or repair the listed tool,
then use **Check again** to recheck dependencies.

The Downloads view pages active jobs and finished history separately, 25 per
page. **Select shown downloads** selects the currently displayed pages.
**Retry failed** applies only to failed selections; **Cancel selected** applies
to active selections; **Remove selected** removes finished history and its logs,
without deleting downloaded files. Failed actions remain selected.

CI runs unit and media-workflow tests on Linux, plus deterministic desktop tests
and unpacked distribution builds on Linux, Windows, and macOS. The live YouTube
test runs separately because site access can be blocked on shared CI networks.
