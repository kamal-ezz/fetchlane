import { describe, expect, it } from "vitest";
import { asBrowser, asId, asUrl } from "../../core/validation/primitives";

describe("URL validation", () => {
  it("allows only credential-free HTTP and HTTPS URLs", () => {
    expect(asUrl("https://example.com/video")).toBe(
      "https://example.com/video",
    );
    expect(() => asUrl("file:///etc/passwd")).toThrow(/http or https/i);
    expect(() => asUrl("javascript:alert(1)")).toThrow(/http or https/i);
    expect(() => asUrl("https://user:secret@example.com/video")).toThrow(
      /username or password/i,
    );
  });
});

describe("identifier validation", () => {
  it("requires a structurally valid UUID", () => {
    expect(asId("00000000-0000-4000-8000-000000000001")).toBe(
      "00000000-0000-4000-8000-000000000001",
    );
    expect(() => asId("------------------------------------")).toThrow(
      "not a valid job id",
    );
  });
});

describe("browser validation", () => {
  it("accepts only supported cookie browsers", () => {
    expect(asBrowser("firefox")).toBe("firefox");
    expect(asBrowser("")).toBeNull();
    expect(() => asBrowser("netscape")).toThrow("Unsupported browser");
  });
});
