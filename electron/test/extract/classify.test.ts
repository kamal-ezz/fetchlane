import { describe, expect, it } from "vitest";
import { detectRestrictionKind } from "../../extract/classify";

describe("detectRestrictionKind", () => {
  it("stays permissive for short tool messages", () => {
    expect(detectRestrictionKind("sign in to confirm your age")).toBe("auth");
    expect(detectRestrictionKind("http error 429: too many requests")).toBe(
      "blocked",
    );
    expect(detectRestrictionKind("this stream uses widevine drm")).toBe("drm");
    expect(detectRestrictionKind("downloading webpage")).toBeNull();
  });
});
