import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtractionResult } from "../../../extract/types";
import {
  AjaxEmbedProbeBackend,
  discoverAjaxPattern,
  extractServerItems,
} from "../../../extract/backends/ajax-embed";

vi.mock("../../../core/url-security", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../core/url-security")>()),
  assertSafeProbeUrl: async (url: string) => url,
}));

describe("AjaxEmbedProbeBackend", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("extracts server items from the page markup", () => {
    const items = extractServerItems(`
      <ul class="watch--servers--list">
        <li data-id="36425" data-server="2" class="server--item">
          <span>StreamWish</span>
        </li>
      </ul>
    `);

    expect(items).toHaveLength(1);
    expect(items[0]?.attrs["data-id"]).toBe("36425");
    expect(items[0]?.attrs["data-server"]).toBe("2");
    expect(items[0]?.label).toBe("StreamWish");
  });

  it("discovers a server endpoint from same-origin scripts", async () => {
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "https://example.com/static/init.js") {
        return new Response(
          `
            $("body").on("click", ".watch--servers--list li.server--item", function() {
              $.ajax({
                url: MyAjaxURL+'Single/Server.php',
                type: 'POST',
                data: {id: $(this).data('id'), i: $(this).data('server')}
              });
            });
          `,
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    const pattern = await discoverAjaxPattern(
      `
        <script>var MyAjaxURL = "https://example.com/ajax/";</script>
        <script src="/static/init.js"></script>
      `,
      "https://example.com/watch/1",
    );

    expect(pattern).toEqual({
      endpoint: "https://example.com/ajax/Single/Server.php",
      fieldMap: { id: "id", i: "server" },
    });
  });

  it("follows AJAX-loaded iframe embeds through nested probing", async () => {
    globalThis.fetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url === "https://example.com/watch/1") {
          return new Response(
            `
            <script>var MyAjaxURL = "https://example.com/ajax/";</script>
            <script src="/static/init.js"></script>
            <ul class="watch--servers--list">
              <li data-id="36425" data-server="2" class="server--item"><span>StreamWish</span></li>
            </ul>
          `,
            { status: 200, headers: { "content-type": "text/html" } },
          );
        }
        if (url === "https://example.com/static/init.js") {
          return new Response(
            `
            $.ajax({
              url: MyAjaxURL+'Single/Server.php',
              type: 'POST',
              data: {id: $(this).data('id'), i: $(this).data('server')}
            });
          `,
            {
              status: 200,
              headers: { "content-type": "application/javascript" },
            },
          );
        }
        if (url === "https://example.com/ajax/Single/Server.php") {
          expect(init?.method).toBe("POST");
          expect(String(init?.body)).toBe("id=36425&i=2");
          return new Response(
            `<iframe src="https://embed.example.com/e/abc123" allowfullscreen></iframe>`,
            { status: 200, headers: { "content-type": "text/html" } },
          );
        }
        throw new Error(`Unexpected fetch: ${url}`);
      },
    ) as typeof fetch;

    const backend = new AjaxEmbedProbeBackend();
    const result = await backend.probe("https://example.com/watch/1", {
      cookiesArgs: () => [],
      depth: 0,
      probeNested: vi.fn(
        async (): Promise<ExtractionResult> => ({
          requestedUrl: "https://embed.example.com/e/abc123",
          backend: "ytdlp",
          capability: { kind: "supported", reason: null, backend: "ytdlp" },
          probe: null,
          sources: [],
          warnings: ["Nested probe succeeded"],
        }),
      ),
    });

    expect(result?.backend).toBe("ytdlp");
    expect(result?.warnings[0]).toContain("Detected 1 server option");
    expect(result?.warnings[1]).toContain("StreamWish");
  });
});
