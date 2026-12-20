import { MAX_ENQUEUE_BATCH } from "@shared/job.types";
import { errorMessage } from "@/lib/errors";
import { createStore } from "./store";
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

export const queueNotice = createStore<{
  added: number;
  skipped: number;
  warning?: string;
} | null>(null);

let latestEnqueue = 0;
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
  const revision = ++latestEnqueue;
  queueNotice.replace(null);
  const warning = await validateDestinations(resolved, requiredBytes);
  const confirmed = await chooseCopies(resolved);
  const ids: string[] = [];
  const skipped = resolved.length - confirmed.length;
  try {
    for (const batch of batches(confirmed))
      ids.push(...(await api.enqueueMany(batch, incognito)));
  } catch (cause) {
    if (!ids.length) throw cause;
    throw new Error(
      `Queued ${ids.length} of ${confirmed.length} downloads before the next batch failed. ${errorMessage(cause)}`,
    );
  }
  if (revision === latestEnqueue)
    queueNotice.replace({
      added: ids.length,
      skipped,
      warning: ids.length ? warning : undefined,
    });
  return ids;
}

async function validateDestination(
  spec: JobSpec,
  requiredBytes: number | null,
) {
  const validation = jobSpecSchema.safeParse(spec);
  if (!validation.success) {
    throw new Error(
      validation.error.issues[0]?.message ?? "Invalid download options.",
    );
  }
  const storage = await checkJobStorage(spec.outputDir, requiredBytes);
  if (storage.status === "error") throw new Error(storage.message);
  return storage;
}

async function validateDestinations(
  resolved: JobSpec[],
  requiredBytes: readonly (number | null)[],
): Promise<string | undefined> {
  let warning: string | undefined;
  let offset = 0;
  for (const batch of batches(resolved)) {
    const checks = await Promise.all(
      batch.map((spec, index) =>
        validateDestination(spec, requiredBytes[offset + index] ?? null),
      ),
    );
    warning ??= checks.find((check) => check.status === "warning")?.message;
    offset += batch.length;
  }
  return warning;
}

async function chooseCopies(resolved: JobSpec[]): Promise<JobSpec[]> {
  const duplicateCounts = new Map<string, number>();
  const completedCounts: number[] = [];
  for (const batch of batches(resolved))
    completedCounts.push(...(await api.completedDuplicateCounts(batch)));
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
  let keepAll: boolean | undefined;
  for (const spec of resolved) {
    const key = duplicateDownloadKey(spec);
    const copies = duplicateCounts.get(key) ?? 0;
    if (copies === 0) {
      duplicateCounts.set(key, 1);
      confirmed.push(spec);
      continue;
    }
    const choice =
      keepAll === undefined
        ? await requestDuplicateConfirmation(
            spec,
            copies + 1,
            resolved.length > 1,
          )
        : { keep: keepAll, applyToAll: true };
    if (choice.applyToAll) keepAll = choice.keep;
    if (!choice.keep) continue;
    spec.outputTemplate = copyOutputTemplate(spec.outputTemplate, copies + 1);
    duplicateCounts.set(key, copies + 1);
    confirmed.push(spec);
  }
  return confirmed;
}

function* batches(specs: JobSpec[]) {
  for (let start = 0; start < specs.length; start += MAX_ENQUEUE_BATCH)
    yield specs.slice(start, start + MAX_ENQUEUE_BATCH);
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
