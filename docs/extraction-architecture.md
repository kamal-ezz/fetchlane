# Fetchlane Extraction Architecture

Fetchlane probes URLs through an ordered extraction pipeline in the Electron
main process. Every backend returns the same normalized result, while downloads
continue to run through the system-installed `yt-dlp` binary.

## Pipeline

The pipeline is assembled in `electron/extract/create-pipeline.ts` and tries
backends in this order:

1. `yt-dlp`
2. Generic page inspection
3. AJAX embed discovery
4. Browser-assisted inspection

Backends run sequentially. A backend can return a result, decline the URL, or
raise a classified extraction failure. The pipeline keeps useful warnings from
earlier attempts and selects the most actionable failure when no backend can
resolve the media.

## Contracts

`electron/extract/types.ts` defines the backend interface, normalized extraction
result, resolved media sources, capability states, and nested-probe context.
Renderer-facing equivalents live in `src/lib/types.ts`.

An extraction result contains:

- The requested URL.
- The backend that resolved it.
- A capability classification.
- Optional normalized video or playlist metadata.
- Direct, HLS, or DASH sources discovered by fallback backends.
- Warnings collected while probing.

## Backends

### yt-dlp

`electron/extract/backends/ytdlp.ts` is the preferred backend. It delegates
metadata extraction to `YtdlpBin`, normalizes yt-dlp output, and classifies
authentication, blocking, DRM, unsupported URL, and network failures.

### Generic

`electron/extract/backends/generic.ts` fetches HTML and scans `src` and `href`
attributes for direct media, HLS, and DASH sources, plus Open Graph and Twitter
card metadata. It is intentionally conservative and returns a classified result
when a page appears blocked, authenticated, unsupported, or DRM-protected. Page
markup is classified with the phrase-anchored patterns in
`electron/extract/classify.ts`, which are stricter than the ones used for tool
output so cookie banners and analytics tags are not mistaken for restrictions.

### AJAX embed

`electron/extract/backends/ajax-embed.ts` handles players that expose alternate
servers through page-specific AJAX requests. It discovers server entries,
resolves request fields, follows embedded frames through the pipeline, and
returns direct sources when available.

### Browser

`electron/extract/backends/browser.ts` loads JavaScript-heavy pages in an
isolated hidden Electron window. The session denies permissions, blocks unsafe
navigations, records media responses, has a fixed timeout, and is cleared after
every probe.

## URL Safety

Every initial and nested probe passes through `electron/core/url-security.ts`.
The guard accepts only public HTTP and HTTPS destinations, resolves DNS, rejects
private and reserved addresses, and rechecks redirects. Browser-assisted probes
apply the same restrictions to navigation and subresource requests.

## Downloads

The queue manager always launches the system-installed `yt-dlp`. Native probe
results enqueue the original media URL and selected format. Fallback results
enqueue the resolved direct or manifest URL. FFmpeg and yt-dlp are required at
startup and are never bundled or updated by Fetchlane.

## Boundaries

- Renderer input is validated with Zod before IPC calls.
- Electron validates every IPC payload independently.
- Extra yt-dlp arguments cannot override executable, output, config, plugin,
  archive, or batch-file controls owned by Fetchlane.
- Probe sessions and browser state are not persisted.
- DRM bypassing is outside the project scope.

## Adding a Backend

1. Implement `ExtractionBackendModule` from `electron/extract/types.ts`.
2. Keep `canHandle` cheap and deterministic.
3. Return normalized sources and capability information.
4. Use `ctx.probeNested` for embeds so URL guards and depth limits remain active.
5. Add focused backend and pipeline tests.
6. Register the backend in `electron/extract/create-pipeline.ts` at the narrowest
   appropriate priority.
