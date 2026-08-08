import { describe, expect, it } from "vitest";
import { validateNetworkOptions } from "../../core/validation/network";

describe("network option validation", () => {
  it("rejects values outside the supported range", () => {
    expect(() =>
      validateNetworkOptions({
        rateLimit: "",
        retries: -1,
        concurrentFragments: 1,
        proxy: "",
      }),
    ).toThrow("retries must be between 0 and 100");
  });
});
