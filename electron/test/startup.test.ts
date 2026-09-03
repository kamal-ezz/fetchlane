import { describe, expect, it, vi } from "vitest";
import { startManagerAfterDependencies } from "../app/startup";

describe("startup dependency gate", () => {
  it.each([
    { ready: true, starts: 1, quits: 0 },
    { ready: false, starts: 0, quits: 1 },
  ])(
    "starts=$starts and quits=$quits when dependencies ready is $ready",
    async ({ ready, starts, quits }) => {
      const startManager = vi.fn();
      const quit = vi.fn();

      await startManagerAfterDependencies({
        dependenciesReady: Promise.resolve(ready),
        startManager,
        quit,
      });

      expect(startManager).toHaveBeenCalledTimes(starts);
      expect(quit).toHaveBeenCalledTimes(quits);
    },
  );
});
