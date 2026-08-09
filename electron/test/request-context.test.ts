import { beforeEach, describe, expect, it, vi } from "vitest";

const safeStorage = {
  isEncryptionAvailable: vi.fn(() => false),
  getSelectedStorageBackend: vi.fn(() => "basic_text"),
  encryptString: vi.fn(),
  decryptString: vi.fn(),
};

vi.mock("electron", () => ({ safeStorage }));

describe("browser request context", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    safeStorage.isEncryptionAvailable.mockReturnValue(false);
  });

  it("keeps browser headers in memory when secure storage is unavailable", async () => {
    const { openRequestContext, sealRequestContext } = await import(
      "../services/request-context"
    );
    const token = sealRequestContext("https://media.example.com/video.m3u8", {
      Authorization: "Bearer secret",
      Referer: "https://media.example.com/watch",
      "User-Agent": "Fetchlane Browser",
    });

    expect(token).toMatch(/^v1:[A-Za-z0-9+/]+={0,2}$/);
    expect(token).not.toContain("secret");
    const context = openRequestContext(
      token ?? undefined,
      "https://media.example.com/video.m3u8",
    );
    expect(context?.headers.get("authorization")).toBe("Bearer secret");
    expect(context?.headers.get("referer")).toBe(
      "https://media.example.com/watch",
    );
    expect(safeStorage.encryptString).not.toHaveBeenCalled();
  });

  it("does not open an in-memory context for another source URL", async () => {
    const { openRequestContext, sealRequestContext } = await import(
      "../services/request-context"
    );
    const token = sealRequestContext("https://media.example.com/one.m3u8", {
      Referer: "https://media.example.com/watch",
    });

    expect(() =>
      openRequestContext(
        token ?? undefined,
        "https://media.example.com/two.m3u8",
      ),
    ).toThrow("invalid or expired");
  });
});
