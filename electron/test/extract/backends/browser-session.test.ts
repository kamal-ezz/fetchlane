import { beforeEach, describe, expect, it, vi } from "vitest";

const setPermissionCheckHandler = vi.fn();
const setPermissionRequestHandler = vi.fn();
const setDevicePermissionHandler = vi.fn();
const onBeforeRequest = vi.fn();
const on = vi.fn();
const browserSession = {
  setPermissionCheckHandler,
  setPermissionRequestHandler,
  setDevicePermissionHandler,
  webRequest: { onBeforeRequest },
  on,
};
const fromPartition = vi.fn(() => browserSession);

vi.mock("electron", () => ({
  session: { fromPartition },
}));

describe("built-in browser session", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("reuses one secured persistent session", async () => {
    const { getBuiltinBrowserSession } = await import(
      "../../../services/builtin-browser-session"
    );

    const first = getBuiltinBrowserSession();
    const second = getBuiltinBrowserSession();

    expect(first).toBe(second);
    expect(fromPartition).toHaveBeenCalledOnce();
    expect(fromPartition).toHaveBeenCalledWith("persist:fetchlane-browser", {
      cache: true,
    });
    expect(setPermissionCheckHandler).toHaveBeenCalledOnce();
    expect(setPermissionRequestHandler).toHaveBeenCalledOnce();
    expect(setDevicePermissionHandler).toHaveBeenCalledOnce();
    expect(onBeforeRequest).toHaveBeenCalledOnce();
    expect(on).toHaveBeenCalledWith("will-download", expect.any(Function));
  });
});
