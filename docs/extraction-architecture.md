# Fetchlane Extraction Architecture

Fetchlane probes URLs with the system-installed `yt-dlp` binary in the Electron
main process, and downloads them with the same binary. There is no second
extractor and no second download engine.

## Pipeline

`electron/extract/pipeline.ts` guards the URL, runs a single `yt-dlp` metadata
probe, and normalizes the outcome. A probe either returns metadata or a
classified capability describing why the URL cannot be downloaded.

## Contracts

`electron/extract/types.ts` defines the normalized extraction result and
capability states. Renderer-facing equivalents live in `src/lib/types.ts`.

An extraction result contains:

- The requested URL.
- A capability classification.
- Optional normalized video or playlist metadata.
- Warnings collected while probing.

## Classification

`electron/extract/classify-ytdlp.ts` turns a failed `yt-dlp` run into an
authentication, blocking, DRM, unsupported, or network capability, using the
phrase-anchored patterns in `electron/extract/classify.ts`. The same patterns
classify download failures in `electron/services/download-failure.ts`.

## URL Safety

Every probe passes through `electron/core/url-security.ts`. The guard accepts
only public HTTP and HTTPS destinations, resolves DNS, rejects private and
reserved addresses, and rechecks redirects.

## Downloads

The queue manager always launches the system-installed `yt-dlp` with the
original media URL and the selected format. Retrying a failed job keeps its ID
and output path so `yt-dlp` continues from the partial file it already wrote.
FFmpeg and yt-dlp are required at startup and are never bundled or updated by
Fetchlane.

## Boundaries

- Renderer input is validated with Zod before IPC calls.
- Electron validates every IPC payload independently.
- Extra yt-dlp arguments cannot override executable, output, config, plugin,
  archive, or batch-file controls owned by Fetchlane.
- Browser state is used only to supply cookies to `yt-dlp`.
- DRM bypassing is outside the project scope.
