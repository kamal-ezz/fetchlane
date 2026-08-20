# Security policy

## Reporting a vulnerability

Please report suspected vulnerabilities privately through GitHub Security
Advisories for `kamal-ezz/fetchlane`. Do not include credentials, private media
URLs, or copied job diagnostics in a public issue.

Include the Fetchlane version, operating system, reproduction steps, and the
smallest safe diagnostic excerpt needed to explain the issue.

## Security model

Fetchlane treats URLs, page content, extraction metadata, and persisted job data
as untrusted input. The app:

- runs the renderer with Electron sandboxing, context isolation, and Node
  integration disabled;
- blocks renderer navigation, popups, webviews, and IPC from untrusted frames;
- serves packaged assets through a traversal-safe custom protocol;
- blocks outbound download and thumbnail connections to loopback, link-local,
  and private network addresses;
- launches `yt-dlp` without a shell and rejects advanced options that can load
  code, configuration, plugins, or execute commands;
- verifies pinned SHA-256 hashes before bundling yt-dlp with `curl_cffi`, LGPL
  FFmpeg/ffprobe, and Deno in Linux x64 releases;
- does not attempt to bypass DRM.

Fetchlane does not store browser sessions or login cookies. yt-dlp sends probes
and downloads through its `curl_cffi` Chrome impersonation handler.
