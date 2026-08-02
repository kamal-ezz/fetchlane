import { PROGRESS_TEMPLATE } from "./download-progress";
import type { JobSpec, NetworkOptions } from "./manager.types";

export function buildDownloadArgs(
  spec: JobSpec,
  network: NetworkOptions,
  cookiesArgs: readonly string[],
): string[] {
  const args: string[] = [
    "--ignore-config",
    "--newline",
    "--no-colors",
    "--progress",
    "--progress-template",
    PROGRESS_TEMPLATE,
    "--no-simulate",
    "-P",
    spec.outputDir,
  ];
  if (spec.format) args.push("-f", spec.format);
  if (spec.outputTemplate) args.push("-o", spec.outputTemplate);
  if (spec.playlistItems && spec.playlistItems.trim()) {
    args.push("--playlist-items", spec.playlistItems.trim());
  }
  args.push(...cookiesArgs);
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
  args.push(...spec.extraArgs);
  args.push(spec.url);
  return args;
}
