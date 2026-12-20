import { assertSafeProbeUrl } from "../core/url-security";
import { redirectedHeaders } from "../core/redirect-headers";
import type { Dispatcher } from "undici";
import { createSafeDispatcher } from "./safe-network";

const PROBE_FETCH_TIMEOUT_MS = 10_000;
const MAX_PROBE_REDIRECTS = 5;
// Downloads use the safe proxy; only page scanning and thumbnails need Undici.
// Only the dispatcher for the current route is kept; "" is the direct route.
let probeDispatcher: { route: string; dispatcher: Promise<Dispatcher> } | null =
  null;
let probeRoute: () => string = () => "";

// With a proxy configured in Settings, page scans and thumbnails go through
// it too, by way of the safe proxy so its address checks still apply. The
// resolver returns that safe proxy URL, or "" to connect directly.
export function routeProbesThrough(resolveProxyUrl: () => string): void {
  probeRoute = resolveProxyUrl;
}

function dispatcherFor(route: string): Promise<Dispatcher> {
  if (probeDispatcher?.route === route) return probeDispatcher.dispatcher;
  const previous = probeDispatcher?.dispatcher;
  const dispatcher = (
    route ? createProxyDispatcher(route) : createSafeDispatcher()
  ).catch((error: unknown) => {
    if (probeDispatcher?.dispatcher === dispatcher) probeDispatcher = null;
    throw error;
  });
  probeDispatcher = { route, dispatcher };
  // Requests already using the old route finish before it closes.
  void previous?.then((old) => old.close()).catch(() => {});
  return dispatcher;
}

async function createProxyDispatcher(proxyUrl: string): Promise<Dispatcher> {
  const { ProxyAgent } = await import("undici");
  return new ProxyAgent(proxyUrl);
}

export type ProbeRequestInit = Omit<RequestInit, "redirect" | "signal">;

export async function probeFetch(
  url: string,
  init: ProbeRequestInit = {},
  signal?: AbortSignal,
): Promise<Response> {
  let currentUrl = await assertSafeProbeUrl(url);
  let requestInit: ProbeRequestInit = { ...init };
  const dispatcher = await dispatcherFor(probeRoute());

  for (
    let redirectCount = 0;
    redirectCount <= MAX_PROBE_REDIRECTS;
    redirectCount++
  ) {
    const timeout = AbortSignal.timeout(PROBE_FETCH_TIMEOUT_MS);
    const fetchOptions: RequestInit & { dispatcher: Dispatcher } = {
      ...requestInit,
      redirect: "manual",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      dispatcher,
    };
    const response = await fetch(currentUrl, fetchOptions);
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;

    const location = response.headers.get("location");
    if (!location) return response;
    if (redirectCount === MAX_PROBE_REDIRECTS) {
      throw new Error(
        `Probe followed more than ${MAX_PROBE_REDIRECTS} redirects.`,
      );
    }

    await response.body?.cancel();
    const nextUrl = await assertSafeProbeUrl(
      new URL(location, currentUrl).toString(),
    );
    requestInit = redirectedRequest(
      requestInit,
      response.status,
      currentUrl,
      nextUrl,
    );
    currentUrl = nextUrl;
  }

  throw new Error("Probe redirect handling failed.");
}

function redirectedRequest(
  init: ProbeRequestInit,
  status: number,
  previousUrl: string,
  nextUrl: string,
): ProbeRequestInit {
  const headers = redirectedHeaders(init.headers, previousUrl, nextUrl);
  const method = (init.method ?? "GET").toUpperCase();
  if (
    status === 303 ||
    ((status === 301 || status === 302) && method === "POST")
  ) {
    headers.delete("content-length");
    headers.delete("content-type");
    return { ...init, method: "GET", body: undefined, headers };
  }
  return { ...init, headers };
}
