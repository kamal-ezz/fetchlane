const MAX_ARGUMENT_COUNT = 256;
const MAX_ARGUMENT_LENGTH = 8 * 1024;
const MAX_TOTAL_LENGTH = 128 * 1024;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;

// Extra arguments come from the renderer, so they are checked against the
// options Fetchlane knows to be safe rather than a list of known-dangerous
// ones: yt-dlp can define new options at runtime (--alias), has undocumented
// aliases (--ppa), and groups short flags (-xo), so no denylist stays closed.
//
// Each entry is the number of values the option consumes, matching yt-dlp's
// own parser. Options that run commands, read or write paths outside the
// output folder, change the network route, load code, or rewrite metadata
// fields yt-dlp later acts on are deliberately absent.
const FLAG = 0;
const VALUE = 1;
const ALLOWED_OPTIONS: ReadonlyMap<string, number> = new Map([
  // Video selection
  ["--playlist-start", VALUE],
  ["--playlist-end", VALUE],
  ["--playlist-items", VALUE],
  ["-I", VALUE],
  ["--min-filesize", VALUE],
  ["--max-filesize", VALUE],
  ["--date", VALUE],
  ["--datebefore", VALUE],
  ["--dateafter", VALUE],
  ["--match-filters", VALUE],
  ["--no-match-filters", FLAG],
  ["--break-match-filters", VALUE],
  ["--no-break-match-filters", FLAG],
  ["--no-playlist", FLAG],
  ["--yes-playlist", FLAG],
  ["--age-limit", VALUE],
  ["--max-downloads", VALUE],
  ["--playlist-reverse", FLAG],
  ["--no-playlist-reverse", FLAG],
  ["--playlist-random", FLAG],
  ["--lazy-playlist", FLAG],
  ["--no-lazy-playlist", FLAG],
  ["--live-from-start", FLAG],
  ["--no-live-from-start", FLAG],
  ["--wait-for-video", VALUE],
  ["--no-wait-for-video", FLAG],
  // Download behaviour
  ["--limit-rate", VALUE],
  ["--rate-limit", VALUE],
  ["-r", VALUE],
  ["--throttled-rate", VALUE],
  ["--retries", VALUE],
  ["-R", VALUE],
  ["--fragment-retries", VALUE],
  ["--retry-sleep", VALUE],
  ["--socket-timeout", VALUE],
  ["--concurrent-fragments", VALUE],
  ["-N", VALUE],
  ["--http-chunk-size", VALUE],
  ["--download-sections", VALUE],
  ["--hls-prefer-native", FLAG],
  ["--hls-prefer-ffmpeg", FLAG],
  ["--hls-use-mpegts", FLAG],
  ["--no-hls-use-mpegts", FLAG],
  ["--hls-split-discontinuity", FLAG],
  ["--no-hls-split-discontinuity", FLAG],
  ["--extractor-retries", VALUE],
  ["--extractor-args", VALUE],
  ["--force-ipv4", FLAG],
  ["-4", FLAG],
  ["--force-ipv6", FLAG],
  ["-6", FLAG],
  ["--geo-bypass", FLAG],
  ["--no-geo-bypass", FLAG],
  ["--geo-bypass-country", VALUE],
  ["--xff", VALUE],
  ["--user-agent", VALUE],
  ["--referer", VALUE],
  ["--add-headers", VALUE],
  ["--sleep-requests", VALUE],
  ["--sleep-interval", VALUE],
  ["--min-sleep-interval", VALUE],
  ["--max-sleep-interval", VALUE],
  ["--sleep-subtitles", VALUE],
  // File naming inside the output folder
  ["--restrict-filenames", FLAG],
  ["--no-restrict-filenames", FLAG],
  ["--windows-filenames", FLAG],
  ["--no-windows-filenames", FLAG],
  ["--trim-filenames", VALUE],
  ["--no-overwrites", FLAG],
  ["-w", FLAG],
  ["--no-part", FLAG],
  ["--mtime", FLAG],
  ["--no-mtime", FLAG],
  ["--write-description", FLAG],
  ["--write-info-json", FLAG],
  ["--no-write-info-json", FLAG],
  ["--write-playlist-metafiles", FLAG],
  ["--no-write-playlist-metafiles", FLAG],
  ["--clean-info-json", FLAG],
  ["--no-clean-info-json", FLAG],
  ["--write-comments", FLAG],
  ["--no-write-comments", FLAG],
  // Thumbnails
  ["--write-thumbnail", FLAG],
  ["--no-write-thumbnail", FLAG],
  ["--write-all-thumbnails", FLAG],
  // Formats
  ["--format", VALUE],
  ["-f", VALUE],
  ["--format-sort", VALUE],
  ["-S", VALUE],
  ["--format-sort-reset", FLAG],
  ["--format-sort-force", FLAG],
  ["--no-format-sort-force", FLAG],
  ["--video-multistreams", FLAG],
  ["--no-video-multistreams", FLAG],
  ["--audio-multistreams", FLAG],
  ["--no-audio-multistreams", FLAG],
  ["--prefer-free-formats", FLAG],
  ["--no-prefer-free-formats", FLAG],
  ["--check-formats", FLAG],
  ["--no-check-formats", FLAG],
  ["--merge-output-format", VALUE],
  ["--preset-alias", VALUE],
  ["-t", VALUE],
  // Subtitles
  ["--write-subs", FLAG],
  ["--no-write-subs", FLAG],
  ["--write-auto-subs", FLAG],
  ["--write-automatic-subs", FLAG],
  ["--no-write-auto-subs", FLAG],
  ["--sub-format", VALUE],
  ["--sub-langs", VALUE],
  // Post-processing
  ["--extract-audio", FLAG],
  ["-x", FLAG],
  ["--audio-format", VALUE],
  ["--audio-quality", VALUE],
  ["--remux-video", VALUE],
  ["--recode-video", VALUE],
  ["--keep-video", FLAG],
  ["-k", FLAG],
  ["--no-keep-video", FLAG],
  ["--post-overwrites", FLAG],
  ["--no-post-overwrites", FLAG],
  ["--embed-subs", FLAG],
  ["--no-embed-subs", FLAG],
  ["--embed-thumbnail", FLAG],
  ["--no-embed-thumbnail", FLAG],
  ["--embed-metadata", FLAG],
  ["--add-metadata", FLAG],
  ["--no-embed-metadata", FLAG],
  ["--embed-chapters", FLAG],
  ["--add-chapters", FLAG],
  ["--no-embed-chapters", FLAG],
  ["--embed-info-json", FLAG],
  ["--no-embed-info-json", FLAG],
  ["--xattrs", FLAG],
  ["--fixup", VALUE],
  ["--convert-subs", VALUE],
  ["--convert-thumbnails", VALUE],
  ["--split-chapters", FLAG],
  ["--no-split-chapters", FLAG],
  ["--remove-chapters", VALUE],
  ["--no-remove-chapters", FLAG],
  ["--force-keyframes-at-cuts", FLAG],
  ["--no-force-keyframes-at-cuts", FLAG],
  // SponsorBlock (the API endpoint stays at its default)
  ["--sponsorblock-mark", VALUE],
  ["--sponsorblock-remove", VALUE],
  ["--sponsorblock-chapter-title", VALUE],
  ["--no-sponsorblock", FLAG],
]);

export function validateExtraArgs(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error("extraArgs must be an array");
  if (value.length > MAX_ARGUMENT_COUNT) {
    throw new Error(
      `extraArgs cannot contain more than ${MAX_ARGUMENT_COUNT} arguments`,
    );
  }

  let totalLength = 0;
  const args = value.map((item, index) => {
    const name = `extraArgs[${index}]`;
    if (typeof item !== "string") throw new Error(`${name} must be a string`);
    const raw = item;
    if (CONTROL_CHARACTERS.test(raw)) {
      throw new Error(`${name} contains control characters`);
    }
    if (raw.length > MAX_ARGUMENT_LENGTH) {
      throw new Error(
        `${name} exceeds the maximum length of ${MAX_ARGUMENT_LENGTH}`,
      );
    }

    totalLength += raw.length;
    if (totalLength > MAX_TOTAL_LENGTH) {
      throw new Error(
        `extraArgs exceed the maximum total length of ${MAX_TOTAL_LENGTH}`,
      );
    }

    const argument = raw.trim();
    if (!argument) throw new Error(`${name} cannot be empty`);
    return argument;
  });
  assertAllowedOptions(args);
  return args;
}

// Walks the arguments the way yt-dlp's option parser does: an option that
// takes a value consumes the next argument whatever it looks like, so only
// the remaining arguments are read as options.
function assertAllowedOptions(
  args: readonly string[],
  visit?: (option: string) => void,
): void {
  for (let index = 0; index < args.length; index++) {
    const name = `extraArgs[${index}]`;
    const argument = args[index]!;
    if (!argument.startsWith("-")) {
      throw new Error(
        `${name} is not a yt-dlp option: ${argument}. Extra arguments cannot add URLs.`,
      );
    }

    const separator = argument.startsWith("--") ? argument.indexOf("=") : -1;
    const option = separator === -1 ? argument : argument.slice(0, separator);
    const valueCount = ALLOWED_OPTIONS.get(option);
    if (valueCount === undefined) {
      throw new Error(`${name} uses an unsupported yt-dlp option: ${option}`);
    }
    visit?.(option);
    if (separator !== -1 && valueCount === FLAG)
      throw new Error(`${name}: ${option} does not take a value`);
    if (separator !== -1) continue;
    if (index + valueCount >= args.length) {
      throw new Error(`${name}: ${option} requires a value`);
    }
    index += valueCount;
  }
}

export function extraArgumentOptions(
  args: readonly string[],
): ReadonlySet<string> {
  const options = new Set<string>();
  assertAllowedOptions(args, (option) => {
    options.add(option);
  });
  return options;
}
