# Fetchlane

## Follow the whole flow

- When fixing a download or conversion, check every affected way to
  start, retry, or resume it, including jobs saved by older versions.
- Check what a failed or cancelled operation leaves behind. Preserve
  existing destination files and keep the previous tool version usable
  if an update fails.
- For async UI changes, exercise requests that finish out of order.
  The latest user action should determine what the UI shows.

## Reproduce in isolation

- Use a temporary app profile and output directory for desktop repros.
  Use the fixtures in `e2e/` for offline runs.
- Run unit tests with `bun run test` so native modules load under Electron.

## Finish the review

- Review the combined diff after fixing findings. Walk the affected
  flow through the renderer, preload, and main process as applicable.
- Keep a regression test when it covers a failure the existing suite
  would miss. A one-off repro is often enough to verify the fix.
