import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp" },
  clipboard: {},
  dialog: {},
  shell: {},
}));

const { ipcArguments, MAX_ENQUEUE_BATCH } = await import("../ipc/arguments");
const { registerIpcHandlers } = await import("../ipc/register");

const JOB_ID = "123e4567-e89b-42d3-a456-426614174000";

function registered(manager: Record<string, unknown>, dependencies = {}) {
  const listeners = new Map<string, (...args: unknown[]) => Promise<unknown>>();
  registerIpcHandlers(
    {
      handle: (channel, listener) =>
        listeners.set(channel, async (...args) =>
          listener({} as never, ...args),
        ),
    },
    { manager, ...dependencies } as never,
  );
  return listeners;
}

describe("IPC arguments", () => {
  it("registers every channel of the contract with its validator", () => {
    expect([...registered({}).keys()].sort()).toEqual(
      Object.keys(ipcArguments).sort(),
    );
  });

  it("rejects an invalid argument before the handler runs", async () => {
    const manager = { cancel: vi.fn(), reorderQueue: vi.fn() };
    const listeners = registered(manager);
    await expect(listeners.get("cancel")!("../../etc")).rejects.toThrow();
    await expect(listeners.get("reorder-queue")!("not a list")).rejects.toThrow(
      "Queue order must be an array",
    );
    expect(manager.cancel).not.toHaveBeenCalled();
    expect(manager.reorderQueue).not.toHaveBeenCalled();

    await listeners.get("cancel")!(JOB_ID);
    expect(manager.cancel).toHaveBeenCalledWith(JOB_ID);
  });

  it("keeps the newer probe cancellable when an older one settles", async () => {
    const checks: { signal: AbortSignal; finish: () => void }[] = [];
    const listeners = registered(
      {},
      {
        withTools: (run: () => Promise<void>) => run(),
        pipeline: {
          probe: (_url: string, signal: AbortSignal) =>
            new Promise<void>((finish) => checks.push({ signal, finish })),
        },
      },
    );
    const probe = listeners.get("probe-url")!;
    const first = probe("https://example.com/first");
    const second = probe("https://example.com/second");
    await Promise.resolve();
    expect(checks[0].signal.aborted).toBe(true);
    checks[0].finish();
    await first;
    expect(checks[1].signal.aborted).toBe(false);
    await listeners.get("cancel-probe")!();
    expect(checks[1].signal.aborted).toBe(true);
    checks[1].finish();
    await second;
  });

  it("limits batches and checks each argument's type", async () => {
    const oversized = Array.from({ length: MAX_ENQUEUE_BATCH + 1 }, () => ({}));
    await expect(ipcArguments["enqueue-many"]([oversized])).rejects.toThrow(
      `up to ${MAX_ENQUEUE_BATCH} jobs`,
    );
    expect(() => ipcArguments["completed-duplicate-counts"]([{}])).toThrow();
    expect(() => ipcArguments["history-page"](["", -1, 10])).toThrow(
      "Invalid history offset",
    );
    expect(() => ipcArguments["clipboard-write-text"]([42])).toThrow();
    expect(() =>
      ipcArguments["window-quit-guard-result"]([1, "yes"]),
    ).toThrow();
    expect(ipcArguments["history-page"](["cats", 0, 25])).toEqual([
      "cats",
      0,
      25,
    ]);
  });
});
