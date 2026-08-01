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
- launches `yt-dlp` without a shell and rejects advanced options that can load
  code, configuration, plugins, or execute commands;
- requires system-installed `yt-dlp` and FFmpeg; it does not download, bundle,
  or update either dependency;
- does not attempt to bypass DRM.

Browser-cookie access is opt-in. Fetchlane passes the selected browser name to
`yt-dlp`; it does not copy browser cookies into its own settings database.
