# Fetchlane Extraction Architecture

Fetchlane probes URLs with the system-installed `yt-dlp` binary in the Electron
main process, and downloads them with the same binary. When `yt-dlp` has no
extractor for a site, Fetchlane scans the page itself for a stream and hands
that stream to `yt-dlp`. There is no second download engine.

## Pipeline

`electron/extract/pipeline.ts` guards the URL, runs a `yt-dlp` metadata probe,
and normalizes the outcome. A probe either returns metadata or a classified
capability describing why the URL cannot be downloaded.

## Page Scan Fallback

If the probe fails as unsupported, `electron/extract/page-scan.ts` fetches the
page without a browser and looks for media it references directly:

- `<video>` and `<source>` elements.
- Open Graph and Twitter stream metadata.
- JSON-LD `contentUrl` values (and `embedUrl` as an embedded player).
- HLS, DASH, and video file URLs written into inline scripts, including
  JSON-escaped ones.

It follows `<iframe>` players up to two levels and eight pages, each request
sent with its parent page as Referer. Candidates are ranked by how explicit
their markup is, then HLS over DASH over plain files. The pipeline probes up to
four of them with `yt-dlp`, passing the page that referenced the stream as
`Referer`; candidates named after standard ad sizes are dropped before probing, and a
probe whose every video format has a banner shape (4:1 or wider) or is under
120px tall is skipped as an ad creative. The first that succeeds becomes the
result, and its Referer is
stored on the job so the download sends it too. A DRM failure on any candidate
ends the scan.

The scan executes no JavaScript. Pages that build the stream URL at runtime,
or hide it behind obfuscated or packed code, stay unsupported.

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

Every probe, scanned page, embedded frame, and scanned stream passes through
`electron/core/url-security.ts`. The guard accepts
only public HTTP and HTTPS destinations, resolves DNS, rejects private and
reserved addresses, and rechecks redirects.

## Downloads

The queue manager always launches the system-installed `yt-dlp` with the
original media URL (for a scanned page, the stream URL plus its Referer) and
the selected format. Retrying a failed job keeps its ID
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
