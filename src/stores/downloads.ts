import { api } from "@/lib/api";
import {
  copyOutputTemplate,
  duplicateDownloadKey,
  requestDuplicateConfirmation,
} from "@/lib/duplicate-download";
import type { JobSpec, StorageCheck } from "@/lib/types";
import { jobSpecSchema } from "@/lib/validation";
import { jobs } from "@/stores/jobs";
import { incognitoMode, settings } from "@/stores/settings";

const STORAGE_CHECK_TTL_MS = 5_000;
const MAX_STORAGE_CHECKS = 32;
const storageChecks = new Map<
  string,
  { checkedAt: number; result: StorageCheck }
>();
const pendingStorageChecks = new Map<string, Promise<StorageCheck>>();

function rememberStorageCheck(key: string, result: StorageCheck): void {
  storageChecks.delete(key);
  storageChecks.set(key, { checkedAt: Date.now(), result });
  // Maps keep insertion order, so the first keys are the oldest.
  for (const oldestKey of storageChecks.keys()) {
    if (storageChecks.size <= MAX_STORAGE_CHECKS) break;
    storageChecks.delete(oldestKey);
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
  const pending = pendingStorageChecks.get(key);
  if (pending) return pending;

  const operation = api
    .storageCheck(outputDir, requiredBytes)
    .then((result) => {
      storageChecks.delete(key);
      if (result.status !== "error") rememberStorageCheck(key, result);
      return result;
    });
  pendingStorageChecks.set(key, operation);
  try {
    return await operation;
  } finally {
    pendingStorageChecks.delete(key);
  }
}

export async function enqueueJob(
  spec: JobSpec,
  requiredBytes: number | null = null,
): Promise<string | null> {
  return (await enqueueJobs([spec], [requiredBytes]))[0] ?? null;
}

export async function enqueueJobs(
  specs: readonly JobSpec[],
  requiredBytes: readonly (number | null)[] = [],
): Promise<string[]> {
  const incognito = incognitoMode.getState();
  const defaults = settings.getState();
  const resolved = specs.map((spec) => resolveJobSpec(spec, defaults));
  await Promise.all(
    resolved.map(async (spec, index) => {
      const validation = jobSpecSchema.safeParse(spec);
      if (!validation.success) {
        throw new Error(
          validation.error.issues[0]?.message ?? "Invalid download options.",
        );
      }
      const storage = await checkJobStorage(
        spec.outputDir,
        requiredBytes[index] ?? null,
      );
      if (storage.status === "error") throw new Error(storage.message);
    }),
  );

  const duplicateCounts = new Map<string, number>();
  const completedCounts = await api.completedDuplicateCounts(resolved);
  resolved.forEach((spec, index) => {
    duplicateCounts.set(
      duplicateDownloadKey(spec),
      completedCounts[index] ?? 0,
    );
  });
  for (const job of jobs.getState().values()) {
    if (
      job.state === "failed" ||
      job.state === "cancelled" ||
      job.state === "completed"
    )
      continue;
    const key = duplicateDownloadKey(job.spec);
    duplicateCounts.set(key, (duplicateCounts.get(key) ?? 0) + 1);
  }

  const confirmed: JobSpec[] = [];
  for (const spec of resolved) {
    const key = duplicateDownloadKey(spec);
    const copies = duplicateCounts.get(key) ?? 0;
    if (copies > 0 && !(await requestDuplicateConfirmation(spec, copies + 1)))
      continue;
    if (copies > 0)
      spec.outputTemplate = copyOutputTemplate(spec.outputTemplate, copies + 1);
    duplicateCounts.set(key, copies + 1);
    confirmed.push(spec);
  }
  return confirmed.length ? api.enqueueMany(confirmed, incognito) : [];
}

function resolveJobSpec(
  spec: JobSpec,
  defaults: ReturnType<typeof settings.getState>,
): JobSpec {
  return {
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
}
