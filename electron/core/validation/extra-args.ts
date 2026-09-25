import { asString } from "./primitives";

const MAX_ARGUMENT_COUNT = 256;
const MAX_ARGUMENT_LENGTH = 8 * 1024;
const MAX_TOTAL_LENGTH = 128 * 1024;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
const DISALLOWED_OPTIONS = new Set([
  "--exec",
  "--exec-before-download",
  "--config-locations",
  "--plugin-dirs",
  "--use-postprocessor",
  "--ffmpeg-location",
  "--downloader",
  "--external-downloader",
  "--downloader-args",
  "--external-downloader-args",
  "--netrc",
  "-n",
  "--netrc-location",
  "--netrc-cmd",
  "--cookies",
  "--cookies-from-browser",
  "--load-info-json",
  "--cache-dir",
  "--rm-cache-dir",
  "--postprocessor-args",
  "--proxy",
  "--geo-verification-proxy",
  "--enable-file-urls",
  "--print-to-file",
  "--download-archive",
  "--output",
  "-o",
  "--paths",
  "-P",
  "--batch-file",
  "-a",
]);
const DISALLOWED_ATTACHED_SHORT_OPTIONS = ["-a", "-n", "-o", "-P"];

export function validateExtraArgs(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error("extraArgs must be an array");
  if (value.length > MAX_ARGUMENT_COUNT) {
    throw new Error(
      `extraArgs cannot contain more than ${MAX_ARGUMENT_COUNT} arguments`,
    );
  }

  let totalLength = 0;
  return value.map((item, index) => {
    const name = `extraArgs[${index}]`;
    const raw = asString(item, name);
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
    const separator = argument.indexOf("=");
    const option = separator === -1 ? argument : argument.slice(0, separator);
    if (isDisallowedOption(option)) {
      throw new Error(`${name} uses a disallowed yt-dlp option: ${option}`);
    }
    return argument;
  });
}

function isDisallowedOption(option: string): boolean {
  if (DISALLOWED_OPTIONS.has(option)) return true;
  if (
    DISALLOWED_ATTACHED_SHORT_OPTIONS.some(
      (blocked) => option.length > blocked.length && option.startsWith(blocked),
    )
  ) {
    return true;
  }
  if (!option.startsWith("--") || option.length <= 2) return false;
  for (const blocked of DISALLOWED_OPTIONS) {
    if (blocked.startsWith(option)) return true;
  }
  return false;
}
