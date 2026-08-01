import * as fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import * as path from "node:path";

/** The result of checking an output directory. */
export type StorageStatus = "ready" | "warning" | "error";

/** A serializable output-storage health result suitable for IPC. */
export interface StorageCheck {
  status: StorageStatus;
  directory: string;
  requiredBytes: number | null;
  freeBytes: number | null;
  message: string;
  /** A stable, non-sensitive reason code for logs or a details view. */
  error: string | null;
}

/** Small filesystem seam used to keep storage checks deterministic in tests. */
export interface StorageCheckInternals {
  stat(directory: string): Promise<{ isDirectory(): boolean }>;
  open(file: string, flags: string): Promise<{ close(): Promise<void> }>;
  unlink(file: string): Promise<void>;
  statfs?: (directory: string) => Promise<{
    bavail: number | bigint;
    bsize: number | bigint;
  }>;
}

const SAFETY_MARGIN_RATIO = 0.1;
const MINIMUM_SAFETY_MARGIN_BYTES = 64 * 1024 * 1024;

const defaultInternals: StorageCheckInternals = {
  stat: (directory) => fs.stat(directory),
  open: (file, flags) => fs.open(file, flags),
  unlink: (file) => fs.unlink(file),
  statfs:
    typeof fs.statfs === "function"
      ? (directory) => fs.statfs(directory)
      : undefined,
};

/**
 * Checks that an output directory exists, is a directory, and can be written
 * to. A temporary file is removed before the check resolves. Free space is
 * best-effort because statfs is not available on every supported platform.
 */
export async function checkOutputStorage(
  directory: string,
  requiredBytes?: number | null,
  internals: StorageCheckInternals = defaultInternals,
): Promise<StorageCheck> {
  const normalizedRequired = normalizeRequiredBytes(requiredBytes);
  if (normalizedRequired === "invalid") {
    return result(
      directory,
      "error",
      null,
      null,
      "The required storage estimate is invalid. Try the download again.",
      "invalid-requirement",
    );
  }

  if (typeof directory !== "string" || directory.trim().length === 0) {
    return result(
      directory,
      "error",
      normalizedRequired,
      null,
      "Choose an output folder.",
      "invalid-directory",
    );
  }

  let stats: { isDirectory(): boolean };
  try {
    stats = await internals.stat(directory);
  } catch (cause) {
    return result(
      directory,
      "error",
      normalizedRequired,
      null,
      statFailureMessage(cause),
      statFailureCode(cause),
    );
  }

  if (!stats.isDirectory()) {
    return result(
      directory,
      "error",
      normalizedRequired,
      null,
      "Output path is not a directory. Choose a folder.",
      "not-directory",
    );
  }

  const probeFailure = await probeWritable(directory, internals);
  if (probeFailure) {
    return result(
      directory,
      "error",
      normalizedRequired,
      null,
      writableFailureMessage(probeFailure),
      "not-writable",
    );
  }

  const freeSpace = await readFreeBytes(directory, internals.statfs);
  if (freeSpace.value !== null && normalizedRequired !== null) {
    if (freeSpace.value < normalizedRequired) {
      return result(
        directory,
        "error",
        normalizedRequired,
        freeSpace.value,
        "There is not enough free space for this download. Free up space or choose another folder.",
        "insufficient-space",
      );
    }

    if (freeSpace.value < requiredWithSafetyMargin(normalizedRequired)) {
      return result(
        directory,
        "warning",
        normalizedRequired,
        freeSpace.value,
        "Free space is close to the estimated download size. Choose another folder or free up space.",
        "low-space",
      );
    }
  }

  if (freeSpace.value === 0) {
    return result(
      directory,
      "error",
      normalizedRequired,
      freeSpace.value,
      "The output folder has no free space. Free up space or choose another folder.",
      "low-space",
    );
  }

  if (freeSpace.unsupported || freeSpace.value === null) {
    return result(
      directory,
      "ready",
      normalizedRequired,
      null,
      "Output folder is writable; free space could not be measured.",
      null,
    );
  }

  return result(
    directory,
    "ready",
    normalizedRequired,
    freeSpace.value,
    "Output folder is ready.",
    null,
  );
}

function result(
  directory: string,
  status: StorageStatus,
  requiredBytes: number | null,
  freeBytes: number | null,
  message: string,
  error: string | null,
): StorageCheck {
  return { status, directory, requiredBytes, freeBytes, message, error };
}

function normalizeRequiredBytes(
  requiredBytes: number | null | undefined,
): number | null | "invalid" {
  if (requiredBytes === undefined || requiredBytes === null) return null;
  if (!Number.isFinite(requiredBytes) || requiredBytes < 0) return "invalid";
  return Math.ceil(requiredBytes);
}

function requiredWithSafetyMargin(requiredBytes: number): number {
  const margin = Math.max(
    MINIMUM_SAFETY_MARGIN_BYTES,
    requiredBytes * SAFETY_MARGIN_RATIO,
  );
  return Math.min(Number.MAX_SAFE_INTEGER, requiredBytes + margin);
}

async function probeWritable(
  directory: string,
  internals: StorageCheckInternals,
): Promise<unknown | null> {
  const probeFile = path.join(directory, `.fetchlane-write-test-${randomUUID()}`);
  let handle: { close(): Promise<void> } | null = null;
  let failure: unknown = null;

  try {
    handle = await internals.open(probeFile, "wx");
  } catch (cause) {
    failure = cause;
  }

  if (handle) {
    try {
      await handle.close();
    } catch (cause) {
      failure = cause;
    }

    try {
      await internals.unlink(probeFile);
    } catch (cause) {
      // A failed cleanup means the probe did not complete safely. Do not
      // report ready while potentially leaving a probe file behind.
      if (!isCode(cause, "ENOENT")) failure ??= cause;
    }
  }

  return failure;
}

async function readFreeBytes(
  directory: string,
  statfs: StorageCheckInternals["statfs"],
): Promise<{ value: number | null; unsupported: boolean }> {
  if (!statfs) return { value: null, unsupported: true };

  try {
    const stats = await statfs(directory);
    const availableBlocks = Number(stats.bavail);
    const blockSize = Number(stats.bsize);
    const freeBytes = availableBlocks * blockSize;

    if (
      !Number.isFinite(availableBlocks) ||
      !Number.isFinite(blockSize) ||
      availableBlocks < 0 ||
      blockSize < 0 ||
      !Number.isFinite(freeBytes)
    ) {
      return { value: null, unsupported: false };
    }

    return {
      value: Math.min(Number.MAX_SAFE_INTEGER, Math.floor(freeBytes)),
      unsupported: false,
    };
  } catch (cause) {
    return { value: null, unsupported: isStatfsUnsupported(cause) };
  }
}

function statFailureMessage(cause: unknown): string {
  if (isCode(cause, "ENOENT")) {
    return "Output folder was not found. Choose an existing folder.";
  }
  if (isCode(cause, "ENOTDIR")) {
    return "Output path is not a directory. Choose a folder.";
  }
  return "Output folder could not be checked. Check the path and permissions.";
}

function statFailureCode(cause: unknown): string {
  if (isCode(cause, "ENOENT")) return "not-found";
  if (isCode(cause, "ENOTDIR")) return "not-directory";
  if (isCode(cause, "EACCES") || isCode(cause, "EPERM")) return "not-readable";
  return "check-failed";
}

function writableFailureMessage(cause: unknown): string {
  if (isCode(cause, "EACCES") || isCode(cause, "EPERM") || isCode(cause, "EROFS")) {
    return "Output folder is not writable. Choose a writable folder or update its permissions.";
  }
  return "Could not write to the output folder. Check the path and permissions.";
}

function isStatfsUnsupported(cause: unknown): boolean {
  return [
    "ENOSYS",
    "ENOTSUP",
    "EOPNOTSUPP",
    "ENOTIMPLEMENTED",
    "ERR_METHOD_NOT_IMPLEMENTED",
    "ERR_NOT_IMPLEMENTED",
  ].some((code) => isCode(cause, code));
}

function isCode(cause: unknown, code: string): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    (cause as { code?: unknown }).code === code
  );
}
