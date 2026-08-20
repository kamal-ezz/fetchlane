import { PROGRESS_TEMPLATE } from "./download-progress";
import { isYouTubeUrl } from "../core/youtube";
import type { SponsorBlockConfig } from "../core/preferences.types";
import type { JobSpec, NetworkOptions } from "./manager.types";
import { IMPERSONATION_ARGS } from "./ytdlp";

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

export function buildDownloadArgs(
  spec: JobSpec,
  network: NetworkOptions,
  runtimeArgs: readonly string[] = [],
): string[] {
  const args: string[] = [
    "--ignore-config",
    "--newline",
    "--no-colors",
    "--progress",
    "--progress-template",
    PROGRESS_TEMPLATE,
    "--no-simulate",
    ...IMPERSONATION_ARGS,
    ...runtimeArgs,
    "-P",
    spec.outputDir,
  ];
  if (spec.format) args.push("-f", spec.format);
  if (spec.outputTemplate) args.push("-o", spec.outputTemplate);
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
  if (network.concurrentFragments > 1) {
    args.push("-N", String(network.concurrentFragments));
  }
  if (isYouTubeUrl(spec.url)) {
    args.push(...sponsorBlockArgs(spec.sponsorblock));
  }
  args.push(...spec.extraArgs);
  args.push(spec.url);
  return args;
}
