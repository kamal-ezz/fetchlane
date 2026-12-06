import { FINAL_OUTPUT_TEMPLATE, PROGRESS_TEMPLATE } from "./download-progress";
import { isYouTubeUrl } from "../core/youtube";
import type { SponsorBlockConfig } from "../shared/preferences.types";
import type { JobSpec, NetworkOptions } from "../shared/job.types";
import { IMPERSONATION_ARGS, refererArgs } from "./ytdlp";

function sponsorBlockArgs(config: SponsorBlockConfig | null | undefined) {
  if (!config || config.action === "none" || !config.categories.length) {
    return [];
  }
  if (config.action === "remove") {
    return ["--sponsorblock-remove", config.categories.join(",")];
  }
  return [
    "--sponsorblock-mark",
    config.categories.join(","),
    "--sponsorblock-chapter-title",
    "%(category_names)l",
  ];
}

export interface DownloadArgOptions {
  // Ignore files from earlier attempts instead of resuming from them.
  forceOverwrites?: boolean;
  runtimeArgs?: readonly string[];
}

// yt-dlp otherwise prints a progress line for every chunk it reads, which is
// hundreds of lines a second on a fast connection. The manager only forwards
// progress every 150ms, so anything faster is parsed and thrown away.
// Available since 2024.04.09, the same release that added --impersonate.
const PROGRESS_DELTA_SECONDS = "0.1";

// Without a pause, yt-dlp spends every retry within milliseconds, so a DNS
// hiccup of a second or two is enough to exhaust them. Back off up to 30s.
const RETRY_SLEEP_ARGS = [
  "--retry-sleep",
  "http:exp=1:30",
  "--retry-sleep",
  "fragment:exp=1:30",
] as const;

export function buildDownloadArgs(
  spec: JobSpec,
  network: NetworkOptions,
  { forceOverwrites = false, runtimeArgs = [] }: DownloadArgOptions = {},
): string[] {
  const args: string[] = [
    "--ignore-config",
    "--newline",
    "--no-colors",
    "--progress",
    "--progress-template",
    PROGRESS_TEMPLATE,
    "--progress-delta",
    PROGRESS_DELTA_SECONDS,
    "--no-simulate",
    "--no-quiet",
    "--print",
    FINAL_OUTPUT_TEMPLATE,
    ...IMPERSONATION_ARGS,
    ...runtimeArgs,
    "-P",
    spec.outputDir,
  ];
  if (spec.format) args.push("-f", spec.format);
  if (spec.referer && spec.title) {
    // Python's regex replacement treats backslashes as escape sequences.
    args.push(
      "--replace-in-metadata",
      "title",
      "(?s)\\A.*\\Z",
      spec.title.replaceAll("\\", "\\\\"),
    );
  }
  const outputTemplate = restorePageTitleTemplate(spec);
  if (outputTemplate) args.push("-o", outputTemplate);
  if (spec.playlistItems?.trim()) {
    args.push("--playlist-items", spec.playlistItems.trim());
  }
  if (network.rateLimit.trim()) {
    args.push("--limit-rate", network.rateLimit.trim());
  }
  if (network.proxy.trim()) {
    args.push("--proxy", network.proxy.trim());
  }
  args.push("--retries", String(network.retries));
  args.push("--fragment-retries", String(network.retries));
  args.push(...RETRY_SLEEP_ARGS);
  // Skipped fragments leave a corrupt file that only fails later at merge time.
  args.push("--abort-on-unavailable-fragments");
  if (forceOverwrites) args.push("--force-overwrites");
  if (network.concurrentFragments > 1) {
    args.push("-N", String(network.concurrentFragments));
  }
  if (isYouTubeUrl(spec.url)) {
    args.push(...sponsorBlockArgs(spec.sponsorblock));
  }
  args.push(...refererArgs(spec.referer));
  args.push(...spec.extraArgs);
  args.push(spec.url);
  return args;
}

// Older builds wrote the page title into the template itself. Recognize the
// generated format so yt-dlp receives the title only through metadata.
function restorePageTitleTemplate(spec: JobSpec): string | null {
  const { outputTemplate, referer, title } = spec;
  if (!outputTemplate || !referer || !title) return outputTemplate;
  const segment = title
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\.+$/g, "")
    .trim()
    .slice(0, 120);
  const bytes = new Uint8Array(140);
  const { written } = new TextEncoder().encodeInto(segment, bytes);
  const literal = new TextDecoder().decode(bytes.subarray(0, written));
  if (!literal) return outputTemplate;
  const prefix = `${literal.replaceAll("%", "%%")} [%(id)s]`;
  if (!outputTemplate.startsWith(prefix)) return outputTemplate;
  const suffix = outputTemplate.slice(prefix.length);
  return /^(?: \(copy \d+\))*\.%\(ext\)s$/.test(suffix)
    ? `%(title)s [%(id)s]${suffix}`
    : outputTemplate;
}
