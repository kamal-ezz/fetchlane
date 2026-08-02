import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkOutputStorage,
  type StorageCheckInternals,
} from "../services/storage";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => fs.rm(directory, { recursive: true, force: true })),
  );
});

async function temporaryDirectory(): Promise<string> {
  const directory = await fs.mkdtemp(
    path.join("/tmp", "fetchlane-storage-test-"),
  );
  temporaryDirectories.push(directory);
  return directory;
}

function fakeInternals(
  freeBytes: number | null,
  options: { statfsError?: unknown; openError?: unknown } = {},
): StorageCheckInternals {
  const openFiles = new Set<string>();
  return {
    stat: async () => ({ isDirectory: () => true }),
    open: async (file) => {
      if (options.openError) throw options.openError;
      openFiles.add(file);
      return {
        close: async () => undefined,
      };
    },
    unlink: async (file) => {
      openFiles.delete(file);
    },
    statfs:
      freeBytes === null && options.statfsError
        ? async () => {
            throw options.statfsError;
          }
        : async () => ({ bavail: freeBytes ?? 0, bsize: 1 }),
  };
}

describe("checkOutputStorage", () => {
  it("checks a real directory and removes its writability probe", async () => {
    const directory = await temporaryDirectory();

    const check = await checkOutputStorage(directory);

    expect(check.status).toBe("ready");
    expect(check.directory).toBe(directory);
    expect(check.freeBytes).toEqual(expect.any(Number));
    expect(await fs.readdir(directory)).toEqual([]);
    expect(JSON.parse(JSON.stringify(check))).toEqual(check);
  });

  it("reports missing paths and files clearly without exposing filesystem errors", async () => {
    const directory = path.join(await temporaryDirectory(), "missing");
    const check = await checkOutputStorage(directory);

    expect(check).toMatchObject({
      status: "error",
      error: "not-found",
      message: "Output folder was not found. Choose an existing folder.",
    });
    expect(check.message).not.toContain(directory);

    const file = path.join(await temporaryDirectory(), "output.txt");
    await fs.writeFile(file, "not a directory");
    const fileCheck = await checkOutputStorage(file);
    expect(fileCheck).toMatchObject({
      status: "error",
      error: "not-directory",
      message: "Output path is not a directory. Choose a folder.",
    });
  });

  it("reports insufficient space and uses a safety margin for warnings", async () => {
    const error = await checkOutputStorage(
      "/output",
      1_001,
      fakeInternals(1_000),
    );
    const warning = await checkOutputStorage(
      "/output",
      900,
      fakeInternals(1_000),
    );

    expect(error).toMatchObject({
      status: "error",
      freeBytes: 1_000,
      requiredBytes: 1_001,
      error: "insufficient-space",
    });
    expect(warning).toMatchObject({
      status: "warning",
      freeBytes: 1_000,
      requiredBytes: 900,
      error: "low-space",
    });
  });

  it("can be ready when statfs is unavailable", async () => {
    const check = await checkOutputStorage(
      "/output",
      10_000,
      fakeInternals(null, {
        statfsError: Object.assign(new Error("private statfs details"), {
          code: "ENOSYS",
        }),
      }),
    );

    expect(check).toMatchObject({
      status: "ready",
      freeBytes: null,
      requiredBytes: 10_000,
    });
    expect(check.message).not.toContain("private statfs details");
  });

  it("sanitizes writability failures", async () => {
    const check = await checkOutputStorage(
      "/output",
      null,
      fakeInternals(null, {
        openError: Object.assign(new Error("secret host path"), {
          code: "EACCES",
        }),
      }),
    );

    expect(check).toMatchObject({ status: "error", error: "not-writable" });
    expect(check.message).not.toContain("secret host path");
  });
});
