import { expect, it, vi } from "vitest";
import { whileCurrent } from "@/lib/while-current";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("keeps only the latest request's result when an older one finishes last", async () => {
  const older = deferred<string>();
  const newer = deferred<string>();
  const apply = vi.fn();

  const stopOlder = whileCurrent(older.promise, apply);
  stopOlder();
  whileCurrent(newer.promise, apply);
  newer.resolve("newer");
  older.resolve("older");
  await Promise.allSettled([older.promise, newer.promise]);
  await Promise.resolve();

  expect(apply.mock.calls).toEqual([["newer"]]);
});

it("reports a failure only while current, and never leaves it unhandled", async () => {
  const fail = vi.fn();
  whileCurrent(Promise.reject(new Error("now")), vi.fn(), fail);
  const stop = whileCurrent(Promise.reject(new Error("late")), vi.fn(), fail);
  stop();
  whileCurrent(Promise.reject(new Error("ignored")), vi.fn());
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(fail.mock.calls.map(([error]) => (error as Error).message)).toEqual([
    "now",
  ]);
});
