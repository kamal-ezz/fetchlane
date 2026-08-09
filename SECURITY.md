# Security policy

## Reporting a vulnerability

Please report suspected vulnerabilities privately through GitHub Security
Advisories for `kamal-ezz/fetchlane`. Do not include credentials, browser
cookies, private media URLs, or copied job diagnostics in a public issue.

Include the Fetchlane version, operating system, reproduction steps, and the
smallest safe diagnostic excerpt needed to explain the issue.

## Security model

Fetchlane treats URLs, page content, extraction metadata, and persisted job data
as untrusted input. The app:

- runs the renderer and browser-assisted probes with Electron sandboxing,
  context isolation, Node integration disabled, and denied permissions;
- blocks renderer navigation, popups, webviews, and IPC from untrusted frames;
- serves packaged assets through a traversal-safe custom protocol;
- blocks outbound download and thumbnail connections to loopback, link-local,
  and private network addresses;
- launches `yt-dlp` without a shell and rejects advanced options that can load
  code, configuration, plugins, or execute commands;
- requires system-installed `yt-dlp` and FFmpeg; it does not download, bundle,
  or update either dependency;
- does not attempt to bypass DRM.

Fetchlane keeps login data in its isolated built-in browser session. For a
matching site, it writes cookies to a permission-restricted temporary Netscape
cookie file that `yt-dlp` reads. These files are removed during normal shutdown,
and stale files from an interrupted run are purged on the next launch. The
persistent built-in browser session can be cleared from Settings.
