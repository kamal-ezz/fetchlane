import { describe, expect, it, vi } from "vitest";
import { startManagerAfterDependencies } from "../app/startup";

describe("startup dependency gate", () => {
  it.each([
    { ready: true, starts: 1, setups: 0 },
    { ready: false, starts: 0, setups: 1 },
  ])(
    "starts=$starts and setups=$setups when dependencies ready is $ready",
    async ({ ready, starts, setups }) => {
      const startManager = vi.fn();
      const showSetup = vi.fn();

      await startManagerAfterDependencies({
        dependenciesReady: Promise.resolve(ready),
        startManager,
        showSetup,
      });

      expect(startManager).toHaveBeenCalledTimes(starts);
      expect(showSetup).toHaveBeenCalledTimes(setups);
    },
  );
});
