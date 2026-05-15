# Fetchlane Extraction Architecture

This document outlines a practical path for extending Fetchlane beyond plain
`yt-dlp` support without pretending we can extract media from every site on the
internet.

## Goal

Support the widest realistic set of video sites by layering multiple extraction
strategies:

1. Native `yt-dlp` extraction for known supported sites.
2. Generic manifest and direct-media discovery for simpler unknown sites.
3. Browser-assisted inspection for JS-heavy pages.
4. Site-specific adapters for high-value unsupported sites.

This is a "cover more sites well" plan, not a DRM bypass plan.

## Non-goals

- Bypassing DRM such as Widevine or FairPlay.
- Guaranteeing support for all websites.
- Running arbitrary third-party adapter code without review.

## Constraints

- Fetchlane is an Electron app with a local main-process backend.
- Download queueing currently assumes `yt-dlp` is the only downloader.
- The probe UI expects a normalized `ProbeResult`.
- Many sites can be identified only after loading scripts or observing network
  requests.

## Proposed Model

Add an extraction pipeline in the main process with explicit backends:

1. `yt-dlp`
   Best first choice for supported domains and playlists.
2. Generic manifest extractor
   For direct `video` tags, HLS, DASH, JSON blobs, and obvious media links.
3. Browser-assisted extractor
   For pages where manifests appear only after runtime JS executes.
4. Site adapters
   Targeted modules for unsupported or unusual sites.

All backends produce the same normalized output shape so the renderer does not
need to care how a page was resolved.

## Core Types

Introduce shared extraction types in `src/lib/types.ts` and mirror them in the
Electron layer:

```ts
export type ExtractionBackend =
  | "ytdlp"
  | "generic"
  | "browser"
  | "adapter";

export type CapabilityKind =
  | "supported"
  | "fallback"
  | "unsupported"
  | "drm"
  | "auth"
  | "blocked";

export interface ExtractionCapability {
  kind: CapabilityKind;
  reason: string | null;
  backend: ExtractionBackend | null;
}

export interface ResolvedMediaSource {
  url: string;
  kind: "direct" | "hls" | "dash";
  headers?: Record<string, string>;
}

export interface ExtractionResult {
  backend: ExtractionBackend;
  capability: ExtractionCapability;
  probe: ProbeResult | null;
  sources: ResolvedMediaSource[];
  warnings: string[];
}
```

This lets Fetchlane say:

- "native `yt-dlp` support"
- "generic HLS manifest found"
- "browser inspection found no downloadable source"
- "blocked because DRM was detected"

## Main-process Structure

Recommended new modules:

- `electron/extract/types.ts`
- `electron/extract/pipeline.ts`
- `electron/extract/backends/ytdlp.ts`
- `electron/extract/backends/generic.ts`
- `electron/extract/backends/browser.ts`
- `electron/extract/adapters/index.ts`

### Pipeline interface

```ts
export interface ExtractionBackendModule {
  id: ExtractionBackend;
  canHandle(url: URL): Promise<boolean> | boolean;
  probe(url: string, ctx: ExtractionContext): Promise<ExtractionResult | null>;
}
```

### Pipeline order

1. Try `yt-dlp` backend.
2. If probe fails with "unsupported URL", try generic backend.
3. If generic backend finds only a JS shell, try browser backend.
4. If URL matches a registered site adapter, let that adapter override earlier
   fallbacks when it is more specific.

This should be implemented as an ordered resolver, not a race between backends,
so user-facing messages stay deterministic.

## Backend Responsibilities

### 1. `yt-dlp` backend

Wrap the existing `YtdlpBin.probeUrl()` behavior and classify failures:

- unsupported extractor
- login required
- geo restriction
- DRM hints
- network failure

This backend remains the only downloader in phase 1. If another backend finds a
manifest, we still prefer to hand that URL back to `yt-dlp` for downloading
when possible.

### 2. Generic backend

Use plain HTTP fetch and HTML parsing to detect:

- `<video src=...>`
- `<source src=...>`
- `.m3u8`
- `.mpd`
- JSON objects containing media URLs
- Open Graph or schema metadata for title/thumbnail hints

Recommended implementation approach:

- Parse HTML with a proper parser such as `node-html-parser` or `cheerio`.
- Search inline scripts with regex only as a fallback.
- Normalize discovered media into `ResolvedMediaSource[]`.

This backend should work well for:

- direct MP4 pages
- simple HLS embeds
- publisher sites with static HTML configs

### 3. Browser-assisted backend

Use a browser-backed runtime probe in the Electron main process. Today this is
implemented with a hidden Electron `BrowserWindow`; Playwright can remain an
optional future upgrade if we need broader automation controls:

- load the page
- wait for network idle or a short custom settle period
- inspect DOM for video elements
- collect network requests for `.m3u8`, `.mpd`, media segments, and JSON APIs

Recommended safety rules:

- strict timeout budget
- no persistent browsing session by default
- opt-in cookies/session reuse only when the user already enabled it
- clear "browser inspection in progress" state in the UI

This backend is expensive, so it should not run first.

### 4. Site adapters

Adapters are local first-party modules that plug into the pipeline. Fetchlane
now includes a registry backend for them, even though no site-specific adapters
ship yet:

```ts
export interface SiteAdapter {
  id: string;
  match(url: URL): boolean;
  probe(url: string, ctx: ExtractionContext): Promise<ExtractionResult | null>;
}
```

Use adapters when:

- a site needs custom API calls
- HTML is useless without a small site-specific token flow
- the generic backend gets close but misses a known pattern

Keep adapters first-party at the start. A third-party plugin ecosystem can wait
until the contract is stable.

## Download Strategy

Do not replace the queue manager immediately. Instead:

1. Probe through the new extraction pipeline.
2. If the result is `backend: "ytdlp"`, enqueue normally.
3. If the result exposes a direct/HLS/DASH source, generate a derived download
   job that still uses `yt-dlp` against the resolved source URL.
4. Only consider additional download engines later if `yt-dlp` cannot handle
   the resolved manifest.

This keeps `electron/manager.ts` mostly intact in phase 1.

## Renderer Changes

The renderer should show what Fetchlane learned, not just success/failure.

### Probe view additions

- backend badge: `yt-dlp`, `Generic`, `Browser`, `Adapter`
- capability badge: `Supported`, `Fallback`, `Auth required`, `DRM`, `Blocked`
- warning list when extraction used a weaker fallback

### Error states

Prefer clear states like:

- `This site appears to use DRM, so Fetchlane cannot download it.`
- `No downloadable media manifest was found after browser inspection.`
- `This page likely needs login cookies.`

## Recommended Rollout

### Phase 1: Extraction abstraction

- Move current `yt-dlp` probing behind a backend interface.
- Add `ExtractionResult` and capability reporting.
- Keep downloads unchanged.

### Phase 2: Generic manifest fallback

- Add HTML fetch + manifest detection.
- Allow fallback probe results for direct media pages.

### Phase 3: Browser-assisted mode

- Add Playwright-backed probing behind a feature flag.
- Use only when `yt-dlp` and generic probing both fail.

### Phase 4: Site adapters

- Add a small adapter registry.
- Implement adapters only for important unsupported targets.

## Product Risks

- Browser-assisted extraction increases app size and complexity.
- More backends mean more ambiguous failure cases unless status messages stay
  disciplined.
- Some sites will still look "almost supported" but fail at download time.
- Anti-bot behavior can make fallback probes flaky unless retry and timeout
  rules are explicit.

## Recommendation

For Fetchlane, the best next step is:

1. Abstract the current `yt-dlp` probe into a backend interface.
2. Add a generic manifest fallback.
3. Expose capability/back-end information in the UI.

That gives a meaningful support expansion with modest complexity. Only after
that should we bring in Playwright.
