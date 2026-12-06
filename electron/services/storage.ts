import * as fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import * as path from "node:path";

export interface StorageCheck {
  status: "ready" | "warning" | "error";
  directory: string;
  requiredBytes: number | null;
  freeBytes: number | null;
  message: string;
  error: string | null;
}

const SAFETY_MARGIN_RATIO = 0.1;
const MINIMUM_SAFETY_MARGIN_BYTES = 64 * 1024 * 1024;

// The IPC handler has already checked that requiredBytes is a finite,
// non-negative number.
export async function checkOutputStorage(
  directory: string,
  requiredBytes: number | null = null,
): Promise<StorageCheck> {
  const required = requiredBytes === null ? null : Math.ceil(requiredBytes);
  const check = (
    status: StorageCheck["status"],
    error: string | null,
    message: string,
    freeBytes: number | null = null,
  ): StorageCheck => ({
    status,
    directory,
    requiredBytes: required,
    freeBytes,
    message,
    error,
  });

  let isDirectory = false;
  try {
    isDirectory = (await fs.stat(directory)).isDirectory();
  } catch (cause) {
    const code = errorCode(cause);
    if (code === "ENOENT")
      return check(
        "error",
        "not-found",
        "Output folder was not found. Choose an existing folder.",
      );
    if (code !== "ENOTDIR")
      return check(
        "error",
        code === "EACCES" || code === "EPERM" ? "not-readable" : "check-failed",
        "Output folder could not be checked. Check the path and permissions.",
      );
  }
  if (!isDirectory)
    return check(
      "error",
      "not-directory",
      "Output path is not a directory. Choose a folder.",
    );

  const writeFailure = await probeWritable(directory);
  if (writeFailure)
    return check(
      "error",
      "not-writable",
      ["EACCES", "EPERM", "EROFS"].includes(errorCode(writeFailure) ?? "")
        ? "Output folder is not writable. Choose a writable folder or update its permissions."
        : "Could not write to the output folder. Check the path and permissions.",
    );

  const free = await readFreeBytes(directory);
  if (free !== null && required !== null) {
    if (free < required)
      return check(
        "error",
        "insufficient-space",
        "There is not enough free space for this download. Free up space or choose another folder.",
        free,
      );
    const margin = Math.max(
      MINIMUM_SAFETY_MARGIN_BYTES,
      required * SAFETY_MARGIN_RATIO,
    );
    if (free < Math.min(Number.MAX_SAFE_INTEGER, required + margin))
      return check(
        "warning",
        "low-space",
        "Free space is close to the estimated download size. Choose another folder or free up space.",
        free,
      );
  }
  if (free === 0)
    return check(
      "error",
      "low-space",
      "The output folder has no free space. Free up space or choose another folder.",
      free,
    );
  if (free === null)
    return check(
      "ready",
      null,
      "Output folder is writable; free space could not be measured.",
    );
  return check("ready", null, "Output folder is ready.", free);
}

// Returns the first error from creating, closing, or removing a probe file.
async function probeWritable(directory: string): Promise<unknown> {
  const probeFile = path.join(
    directory,
    `.fetchlane-write-test-${randomUUID()}`,
  );
  let handle: fs.FileHandle;
  try {
    handle = await fs.open(probeFile, "wx");
  } catch (cause) {
    return cause;
  }
  let failure: unknown = null;
  await handle.close().catch((cause: unknown) => {
    failure = cause;
  });
  await fs.unlink(probeFile).catch((cause: unknown) => {
    if (errorCode(cause) !== "ENOENT") failure ??= cause;
  });
  return failure;
}

async function readFreeBytes(directory: string): Promise<number | null> {
  try {
    const stats = await fs.statfs(directory);
    const blocks = Number(stats.bavail);
    const blockSize = Number(stats.bsize);
    const bytes = blocks * blockSize;
    if (blocks < 0 || blockSize < 0 || !Number.isFinite(bytes)) return null;
    return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(bytes));
  } catch {
    return null;
  }
}

function errorCode(cause: unknown): string | undefined {
  return (cause as NodeJS.ErrnoException | null | undefined)?.code;
}
