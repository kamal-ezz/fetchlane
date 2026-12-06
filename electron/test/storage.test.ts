import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  active: false,
  freeBytes: null as number | null,
  statfsError: null as unknown,
  openError: null as unknown,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const real: Record<string, unknown> = await importOriginal();
  type Fn = (...args: unknown[]) => unknown;
  const stubs: Record<string, Fn> = {
    stat: async () => ({ isDirectory: () => true }),
    open: async () => {
      if (fake.openError) throw fake.openError;
      return { close: async () => undefined };
    },
    unlink: async () => undefined,
    statfs: async () => {
      if (fake.statfsError) throw fake.statfsError;
      return { bavail: fake.freeBytes ?? 0, bsize: 1 };
    },
  };
  const mocked = { ...real };
  for (const [name, stub] of Object.entries(stubs))
    mocked[name] = (...args: unknown[]) =>
      fake.active ? stub(...args) : (real[name] as Fn)(...args);
  return mocked;
});

import { checkOutputStorage } from "../services/storage";

function fakeInternals(
  freeBytes: number | null,
  options: { statfsError?: unknown; openError?: unknown } = {},
): void {
  Object.assign(fake, {
    active: true,
    freeBytes,
    statfsError: options.statfsError ?? null,
    openError: options.openError ?? null,
  });
}

const temporaryDirectories: string[] = [];

afterEach(async () => {
  fake.active = false;
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => fs.rm(directory, { recursive: true, force: true })),
  );
});

async function temporaryDirectory(): Promise<string> {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "fetchlane-storage-test-"),
  );
  temporaryDirectories.push(directory);
  return directory;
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
    fakeInternals(1_000);
    const error = await checkOutputStorage("/output", 1_001);
    const warning = await checkOutputStorage("/output", 900);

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
    fakeInternals(null, {
      statfsError: Object.assign(new Error("private statfs details"), {
        code: "ENOSYS",
      }),
    });
    const check = await checkOutputStorage("/output", 10_000);

    expect(check).toMatchObject({
      status: "ready",
      freeBytes: null,
      requiredBytes: 10_000,
    });
    expect(check.message).not.toContain("private statfs details");
  });

  it("sanitizes writability failures", async () => {
    fakeInternals(null, {
      openError: Object.assign(new Error("secret host path"), {
        code: "EACCES",
      }),
    });
    const check = await checkOutputStorage("/output", null);

    expect(check).toMatchObject({ status: "error", error: "not-writable" });
    expect(check.message).not.toContain("secret host path");
  });
});
