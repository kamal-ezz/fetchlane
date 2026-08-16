import { assertSafeProbeUrl } from "../core/url-security";
import { redirectedHeaders } from "../core/redirect-headers";
import type { Dispatcher } from "undici";
import { createSafeDispatcher } from "./safe-network";

const PROBE_FETCH_TIMEOUT_MS = 10_000;
const MAX_PROBE_REDIRECTS = 5;
const probeDispatcher = createSafeDispatcher();

export type ProbeRequestInit = Omit<RequestInit, "redirect" | "signal">;

export async function probeFetch(
  url: string,
  init: ProbeRequestInit = {},
): Promise<Response> {
  let currentUrl = await assertSafeProbeUrl(url);
  let requestInit: ProbeRequestInit = { ...init };

  for (
    let redirectCount = 0;
    redirectCount <= MAX_PROBE_REDIRECTS;
    redirectCount++
  ) {
    const fetchOptions: RequestInit & { dispatcher: Dispatcher } = {
      ...requestInit,
      redirect: "manual",
      signal: AbortSignal.timeout(PROBE_FETCH_TIMEOUT_MS),
      dispatcher: probeDispatcher,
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
