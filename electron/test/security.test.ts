import * as path from "path";
import { describe, expect, it } from "vitest";
import {
  isHttpOrHttpsUrl,
  isPathInside,
  isTrustedAppUrl,
  isTrustedRendererUrl,
  resolveAppProtocolPath,
} from "../core/security";

const DEV_ORIGIN = "http://localhost:1420";

describe("renderer URL trust", () => {
  it("allows only the exact development origin and app origin", () => {
    expect(
      isTrustedRendererUrl(
        "http://localhost:1420/queue?tab=active",
        DEV_ORIGIN,
      ),
    ).toBe(true);
    expect(isTrustedRendererUrl("app://localhost/settings", null)).toBe(true);
    expect(isTrustedAppUrl("app://LOCALHOST/assets/app.js")).toBe(true);
  });

  it("rejects malformed and lookalike origins", () => {
    for (const candidate of [
      "https://localhost:1420/",
      "http://localhost:1421/",
      "http://localhost.evil:1420/",
      "http://user@localhost:1420/",
      "app://localhost.evil/",
      "app://localhost:1234/",
      "app://user@localhost/",
      "app://local\nhost/",
      "not a URL",
    ]) {
      expect(isTrustedRendererUrl(candidate, DEV_ORIGIN)).toBe(false);
    }
    expect(isTrustedRendererUrl("http://localhost:1420/", null)).toBe(false);
  });
});

describe("web URL trust", () => {
  it("allows HTTP(S) and rejects other navigation schemes", () => {
    expect(isHttpOrHttpsUrl("http://example.com/video")).toBe(true);
    expect(isHttpOrHttpsUrl("https://example.com/video")).toBe(true);
    expect(isHttpOrHttpsUrl("file:///etc/passwd")).toBe(false);
    expect(isHttpOrHttpsUrl("javascript:alert(1)")).toBe(false);
    expect(isHttpOrHttpsUrl("data:text/html,hello")).toBe(false);
  });
});

describe("app protocol path resolution", () => {
  const buildDir = path.resolve("test-fixtures", "build");

  it("maps the root and valid encoded asset paths inside the build directory", () => {
    expect(resolveAppProtocolPath("app://localhost/", buildDir)).toBe(
      path.join(buildDir, "index.html"),
    );
    expect(
      resolveAppProtocolPath(
        "app://localhost/assets/My%20File.js?v=1",
        buildDir,
      ),
    ).toBe(path.join(buildDir, "assets", "My File.js"));
  });

  it("rejects foreign origins, malformed escapes, NULs, and traversal", () => {
    for (const candidate of [
      "app://other/index.html",
      "app://localhost/%",
      "app://localhost/%00",
      "app://localhost/../../secret.txt",
      "app://localhost/%2e%2e/secret.txt",
      "app://localhost/assets/%2e%2e%2f%2e%2e%2fsecret.txt",
      "app://localhost/assets/%2e%2e%5csecret.txt",
    ]) {
      expect(resolveAppProtocolPath(candidate, buildDir)).toBeNull();
    }
  });

  it("recognizes containment without prefix-confusion", () => {
    expect(
      isPathInside(buildDir, path.join(buildDir, "assets", "app.js")),
    ).toBe(true);
    expect(isPathInside(buildDir, `${buildDir}-backup/app.js`)).toBe(false);
    expect(isPathInside(buildDir, path.resolve(buildDir, "..", "secret"))).toBe(
      false,
    );
  });
});
