import { session } from "electron";
import { isHttpOrHttpsUrl } from "../core/security";
import { parseProbeUrl } from "../core/url-security";
import type { HlsRequestSession } from "./hls-download.types";

const PARTITION = "persist:fetchlane-browser";
const REQUEST_PARTITION = "fetchlane-hls";

let browserSession: Electron.Session | null = null;
let requestSession: Electron.Session | null = null;

export type BrowserSessionHydrator = (
  url: string,
  signal?: AbortSignal,
) => Promise<void>;

export function getBuiltinBrowserSession(): Electron.Session {
  if (browserSession) return browserSession;
  browserSession = session.fromPartition(PARTITION, { cache: true });
  secureSession(browserSession);
  return browserSession;
}

export function getBuiltinBrowserRequestSession(
  hydrate?: BrowserSessionHydrator,
): HlsRequestSession {
  const sourceSession = getBuiltinBrowserSession();
  const targetSession = getRequestSession();
  return {
    userAgent: sourceSession.getUserAgent(),
    fetch: async (url, init) => {
      // fetchDirectDownload already resolved this URL, and the safe proxy blocks
      // private addresses at connect time, so this only repeats the cheap checks.
      const safeUrl = parseProbeUrl(url).toString();
      const headers = new Headers(init.headers);
      const fetchOnce = async () => {
        const requestHeaders = new Headers(headers);
        const cookies = await sourceSession.cookies.get({ url: safeUrl });
        if (!requestHeaders.has("Cookie") && cookies.length > 0) {
          requestHeaders.set(
            "Cookie",
            cookies.map(({ name, value }) => `${name}=${value}`).join("; "),
          );
        }
        applyReferrerPolicy(requestHeaders, safeUrl);
        return targetSession.fetch(safeUrl, {
          ...init,
          headers: Object.fromEntries(requestHeaders.entries()),
          credentials: "include",
          redirect: "manual",
          bypassCustomProtocolHandlers: true,
        });
      };
      const referer = headers.get("Referer");
      const response = await fetchOnce();
      if (!hydrate || !referer || !isBrowserHydrationStatus(response.status)) {
        return response;
      }
      try {
        await hydrate(referer, init.signal ?? undefined);
      } catch {
        return response;
      }
      await response.body?.cancel();
      return fetchOnce();
    },
  };
}

function isBrowserHydrationStatus(status: number): boolean {
  return status === 401 || status === 403;
}

// Chromium cancels a request with ERR_BLOCKED_BY_CLIENT unless the Referer it is
// handed already equals what its default referrer policy would send, so a captured
// page URL has to be reduced before Chromium sees it. The untrimmed value stays
// available for hydration, which needs the page itself rather than its origin.
function applyReferrerPolicy(headers: Headers, url: string): void {
  const referer = headers.get("Referer");
  if (!referer) return;
  const source = URL.parse(referer);
  const target = new URL(url);
  if (source?.origin === target.origin) return;
  if (
    !source ||
    (source.protocol === "https:" && target.protocol !== "https:")
  ) {
    headers.delete("Referer");
    return;
  }
  headers.set("Referer", `${source.origin}/`);
}

export async function clearBuiltinBrowserData(): Promise<void> {
  const sessions = [getBuiltinBrowserSession(), getRequestSession()];
  await Promise.all([
    ...sessions.map((targetSession) => targetSession.clearStorageData()),
    ...sessions.map((targetSession) => targetSession.clearCache()),
    ...sessions.map((targetSession) => targetSession.closeAllConnections()),
  ]);
}

export async function setBuiltinBrowserProxy(proxyUrl: string): Promise<void> {
  const sessions = [getBuiltinBrowserSession(), getRequestSession()];
  await Promise.all(
    sessions.map((targetSession) =>
      targetSession.setProxy({
        proxyRules: proxyUrl,
        proxyBypassRules: "<-loopback>",
      }),
    ),
  );
  await Promise.all(
    sessions.map((targetSession) => targetSession.closeAllConnections()),
  );
}

function getRequestSession(): Electron.Session {
  if (requestSession) return requestSession;
  requestSession = session.fromPartition(REQUEST_PARTITION, { cache: false });
  return requestSession;
}

function secureSession(targetSession: Electron.Session): void {
  targetSession.setPermissionCheckHandler(() => false);
  targetSession.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  targetSession.setDevicePermissionHandler(() => false);
  targetSession.webRequest.onBeforeRequest((details, callback) => {
    const isNavigation =
      details.resourceType === "mainFrame" ||
      details.resourceType === "subFrame";
    callback({ cancel: isNavigation && !isHttpOrHttpsUrl(details.url) });
  });
  targetSession.on("will-download", (event) => event.preventDefault());
}
