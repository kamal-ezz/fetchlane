import { describe, expect, it } from "vitest";
import {
  detectDocumentRestriction,
  detectRestrictionKind,
} from "../../extract/classify";

function page(body: string): string {
  return `<html><head><title>watch</title></head><body>${body}</body></html>`.toLowerCase();
}

describe("detectDocumentRestriction", () => {
  it("ignores cookie banners and consent copy", () => {
    expect(
      detectDocumentRestriction(
        page(
          `<div id="cookie-banner">We use cookies to improve your experience.
           Read our cookie policy. <button>Accept cookies</button></div>`,
        ),
      ),
    ).toBeNull();
  });

  it("ignores third-party analytics and CDN references", () => {
    expect(
      detectDocumentRestriction(
        page(
          `<script src="https://static.cloudflareinsights.com/beacon.min.js"></script>
           <script src="https://cdnjs.cloudflare.com/ajax/libs/hls.js/1.4.0/hls.min.js"></script>`,
        ),
      ),
    ).toBeNull();
  });

  it("ignores an ordinary login link in site navigation", () => {
    expect(
      detectDocumentRestriction(
        page(
          `<nav><a href="/login">Log in</a><a href="/signup">Sign up</a></nav>`,
        ),
      ),
    ).toBeNull();
  });

  it("detects a real authentication wall", () => {
    expect(
      detectDocumentRestriction(page(`<h1>Please sign in to continue</h1>`)),
    ).toBe("auth");
    expect(
      detectDocumentRestriction(page(`<p>This content is members-only.</p>`)),
    ).toBe("auth");
  });

  it("detects a real anti-bot interstitial", () => {
    expect(
      detectDocumentRestriction(
        page(
          `<h1>Attention Required!</h1><p>Checking your browser before accessing.</p>`,
        ),
      ),
    ).toBe("blocked");
  });

  it("detects DRM key systems", () => {
    expect(
      detectDocumentRestriction(
        page(
          `<script>navigator.requestMediaKeySystemAccess("com.widevine.alpha")</script>`,
        ),
      ),
    ).toBe("drm");
  });
});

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
