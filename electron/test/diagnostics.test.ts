import { expect, it } from "vitest";
import { redactDiagnostics } from "../shared/diagnostics";

it("redacts signed links, credentials, and headers without losing other lines", () => {
  const text = [
    "request https://media.test/movie.mp4?Expires=42&Signature=secret",
    "URL: https://name:password@origin.test/page#secret",
    "Cookie: session=secret; other=value",
    "Authorization: Bearer secret",
    '{"Cookie": "private=secret"}',
    "{'Authorization': 'Bearer secret'}",
    "--add-headers=X-Private-Header:secret",
    "HTTP Error 403",
  ].join("\n");
  const safe = redactDiagnostics(text);
  expect(safe).not.toMatch(/secret|password|Signature|session|Expires/);
  expect(safe).toContain("media.test/movie.mp4");
  expect(safe).toContain("HTTP Error 403");
  expect(redactDiagnostics(safe)).toEqual(safe);
});
