import { afterEach, expect, it, vi } from "vitest";

vi.mock("undici", () => ({
  Agent: class {
    close = vi.fn(async () => {});
  },
  ProxyAgent: class {
    close = vi.fn(async () => {});
    constructor(readonly uri: string) {}
  },
}));

interface ProxyAgentStub {
  uri: string;
  close: () => Promise<void>;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("sends requests through the configured proxy route and closes the old one on change", async () => {
  const { probeFetch, routeProbesThrough } = await import(
    "../services/probe-http"
  );
  const fetch = vi.fn(
    async (_url: string, _options: RequestInit & { dispatcher: unknown }) =>
      new Response("ok"),
  );
  vi.stubGlobal("fetch", fetch);
  let route = "http://token:tag@127.0.0.1:1/";
  routeProbesThrough(() => route);

  await probeFetch("https://93.184.216.34/one");
  const proxied = fetch.mock.calls[0]![1].dispatcher as ProxyAgentStub;
  expect(proxied.uri).toBe("http://token:tag@127.0.0.1:1/");

  route = "";
  await probeFetch("https://93.184.216.34/two");
  expect(fetch.mock.calls[1]![1].dispatcher).not.toBe(proxied);
  await vi.waitFor(() => expect(proxied.close).toHaveBeenCalled());
});
