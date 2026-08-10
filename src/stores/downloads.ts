import { api } from "@/lib/api";
import {
  copyOutputTemplate,
  duplicateCount,
  requestDuplicateConfirmation,
} from "@/lib/duplicate-download";
import {
  supportsNativeDirectNetwork,
  type Job,
  type JobSpec,
  type StorageCheck,
} from "@/lib/types";
import { jobSpecSchema } from "@/lib/validation";
import { addQueuedJob, jobs } from "@/stores/jobs";
import { settings } from "@/stores/settings";

const STORAGE_CHECK_TTL_MS = 5_000;
const MAX_STORAGE_CHECKS = 32;
const storageChecks = new Map<
  string,
  { checkedAt: number; result: StorageCheck }
>();

function rememberStorageCheck(key: string, result: StorageCheck): void {
  storageChecks.delete(key);
  storageChecks.set(key, { checkedAt: Date.now(), result });
  while (storageChecks.size > MAX_STORAGE_CHECKS) {
    const oldestKey = storageChecks.keys().next().value;
    if (oldestKey !== undefined) storageChecks.delete(oldestKey);
    else break;
  }
}

export async function checkJobStorage(
  outputDir: string,
  requiredBytes: number | null = null,
): Promise<StorageCheck> {
  const key = `${outputDir}\0${requiredBytes ?? "unknown"}`;
  const cached = storageChecks.get(key);
  if (cached && Date.now() - cached.checkedAt < STORAGE_CHECK_TTL_MS) {
    return cached.result;
  }
  const result = await api.storageCheck(outputDir, requiredBytes);
  if (result.status === "error") storageChecks.delete(key);
  else rememberStorageCheck(key, result);
  return result;
}

export async function enqueueJob(
  spec: JobSpec,
  requiredBytes: number | null = null,
): Promise<string | null> {
  const validation = jobSpecSchema.safeParse(spec);
  if (!validation.success) {
    throw new Error(
      validation.error.issues[0]?.message ?? "Invalid download options.",
    );
  }
  const storage = await checkJobStorage(spec.outputDir, requiredBytes);
  if (storage.status === "error") throw new Error(storage.message);

  const defaults = settings.getSnapshot();
  const resolvedSpec: JobSpec = {
    ...spec,
    sponsorblock: spec.sponsorblock ?? {
      ...defaults.sponsorblock,
      categories: [...defaults.sponsorblock.categories],
    },
    networkOptions: {
      rateLimit: defaults.rateLimit,
      retries: defaults.retries,
      concurrentFragments: defaults.concurrentFragments,
      proxy: defaults.proxy,
      ...(spec.networkOptions ?? {}),
    },
    collection: spec.collection ?? null,
  };
  const network = resolvedSpec.networkOptions;
  if (
    resolvedSpec.downloadEngine !== undefined &&
    resolvedSpec.downloadEngine !== "ytdlp" &&
    network &&
    !supportsNativeDirectNetwork(network.rateLimit ?? "", network.proxy ?? "")
  ) {
    throw new Error(
      "Custom proxy settings are not supported by Fetchlane's native downloader.",
    );
  }
  const duplicates = duplicateCount(jobs.getSnapshot().values(), resolvedSpec);
  if (duplicates > 0) {
    const confirmed = await requestDuplicateConfirmation(
      resolvedSpec,
      duplicates + 1,
    );
    if (!confirmed) return null;
    resolvedSpec.outputTemplate = copyOutputTemplate(
      resolvedSpec.outputTemplate,
      duplicates + 1,
    );
  }

  const id = await api.enqueue(resolvedSpec);
  addQueuedJob(id, resolvedSpec);
  return id;
}

// Retries the existing job so a native download resumes from its checkpoint.
// Starting a fresh copy is what "download again" is for.
export function retryJob(job: Job): Promise<void> {
  return api.retry(job.id);
}
