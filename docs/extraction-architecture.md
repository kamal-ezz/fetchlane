# Fetchlane extraction architecture

The renderer requests a probe through the preload bridge. The main process
checks the IPC arguments and runs `electron/extract/pipeline.ts` once the
managed tools are ready. The pipeline checks the URL and asks `yt-dlp` for
metadata. The same binary handles downloads. Editing the URL cancels the
previous interactive check, including page requests and the probe process.
A download refreshing its own stream uses a separate cancellation signal.

`electron/extract/types.ts` defines the result contract, mirrored in
`src/lib/types.ts`. A result carries the requested URL, capability, optional
video or playlist metadata, and warnings. URL validation can reject the
request before a result is produced.

## Page scan fallback

An `unsupported` probe result triggers `electron/extract/page-scan.ts`.
The scanner reads HTML and looks for media in video and source elements,
Open Graph and Twitter metadata, JSON-LD `contentUrl` fields, and inline
scripts, including JSON-escaped URLs. It also follows iframes and JSON-LD
`embedUrl` entries. It reads up to 4 MiB per HTML response and attempts up
to eight pages, including the original, at a maximum frame depth of two.
Frame requests send the parent page as their `Referer`.

The scan visits pages breadth-first. Within each page, explicit markup
ranks ahead of script URLs, with HLS preferred over DASH and plain files
within the same source type. URLs containing standard ad dimensions are
filtered out. The pipeline checks and probes up to four candidates with
`yt-dlp`, passing the referencing page as `Referer`. It skips a candidate
when every video format with usable dimensions is at least 4:1 or under
120 pixels tall. The first usable result supplies the stream URL and its
`Referer` to the queue. A candidate classified as DRM ends the scan.

The scanner reads markup and script text without executing page JavaScript.
Streams that only become visible after script execution are outside this
fallback's reach.

## Failure classification and URL safety

`electron/extract/classify-ytdlp.ts` maps probe failures to `auth`, `drm`,
`blocked`, or `unsupported`. Network failures map to `blocked`, with a
network-specific reason. The probe and download classifiers in
`electron/extract/classify.ts` ignore URLs quoted in error messages.
HTTP 403 and 429 get separate explanations. An actual access denial
stops the initial check before the page scan.

`electron/core/url-security.ts` checks that probe URLs, scanned pages,
redirect destinations, and scanned media candidates use public HTTP or
HTTPS destinations. `electron/services/probe-http.ts` checks each page
redirect, and `electron/services/safe-network.ts` checks DNS answers at
connection time. The local safe proxy in `electron/services/safe-proxy.ts`
checks destinations for managed `yt-dlp` requests, including requests routed
through a configured upstream proxy.

The main process validates probe and job inputs independently of renderer
validation. Extra yt-dlp arguments cannot override Fetchlane-owned executable,
output, config, plugin, archive, or batch-file controls. Browser sign-in
supplies cookies through `--cookies-from-browser`. Fetchlane leaves
DRM-protected media unavailable.

## Downloads and managed tools

The queue launches `yt-dlp` with the job URL and selected format. For a
scanned page, the first attempt uses the stream URL and `Referer` found by
the probe. Retries, resumed downloads and restored jobs check the original
page for a fresh stream. Older jobs use their saved player frame when the
original page is unavailable. The selected format and job ID stay the same.

A failed merge records that its next retry needs a fresh download. That
retry uses a per-job workspace so an overwrite cannot replace a file in
the destination. Subsequent attempts resume in the workspace. Removing a
job discards its workspace and leaves published files in place.

Fetchlane redacts URL credentials, query strings, fragments and sensitive
headers in new job logs and copied diagnostics. Saved job options retain
the original values needed to run the download. Incognito jobs stay out of
the database and its history search index.

`electron/services/tool-manager.ts` installs missing tools under the active
profile's `tools/` directory. New profiles default to `~/.fetchlane` and
existing Electron profiles with a jobs database are reused. The manager
checks for yt-dlp updates daily and coordinates replacements with active
downloads and probes.

`electron/services/tools.ts` verifies tool archives against their publishers'
SHA-256 checksums and stages replacements before installation. It restores
previous files if installation or validation fails. ZIP extraction runs
in-process. The unpacked yt-dlp build uses Fetchlane's Electron executable
as its Node.js runtime for JavaScript challenges.
