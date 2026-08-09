import { session } from "electron";
import { isHttpOrHttpsUrl } from "../core/security";
import { assertSafeProbeUrl, parseProbeUrl } from "../core/url-security";

const PARTITION = "persist:fetchlane-browser";

let browserSession: Electron.Session | null = null;

export function getBuiltinBrowserSession(): Electron.Session {
  if (browserSession) return browserSession;
  browserSession = session.fromPartition(PARTITION, { cache: true });
  secureSession(browserSession);
  return browserSession;
}

export async function clearBuiltinBrowserData(): Promise<void> {
  const targetSession = getBuiltinBrowserSession();
  await Promise.all([
    targetSession.clearStorageData(),
    targetSession.clearCache(),
    targetSession.closeAllConnections(),
  ]);
}

export async function setBuiltinBrowserProxy(proxyUrl: string): Promise<void> {
  const targetSession = getBuiltinBrowserSession();
  await targetSession.setProxy({
    proxyRules: proxyUrl,
    proxyBypassRules: "<-loopback>",
  });
  await targetSession.closeAllConnections();
}

function secureSession(targetSession: Electron.Session): void {
  const checkedHosts = new Map<string, Promise<string>>();
  targetSession.setPermissionCheckHandler(() => false);
  targetSession.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  targetSession.setDevicePermissionHandler(() => false);
  targetSession.webRequest.onBeforeRequest((details, callback) => {
    const isNavigation =
      details.resourceType === "mainFrame" ||
      details.resourceType === "subFrame";
    if (!isHttpOrHttpsUrl(details.url)) {
      callback({ cancel: isNavigation });
      return;
    }
    let parsed: URL;
    try {
      parsed = parseProbeUrl(details.url);
    } catch {
      callback({ cancel: true });
      return;
    }
    let check = checkedHosts.get(parsed.hostname);
    if (!check) {
      check = assertSafeProbeUrl(details.url);
      checkedHosts.set(parsed.hostname, check);
      void check.finally(() => checkedHosts.delete(parsed.hostname));
    }
    void check.then(
      () => callback({ cancel: false }),
      () => callback({ cancel: true }),
    );
  });
  targetSession.on("will-download", (event) => event.preventDefault());
}
