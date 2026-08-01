import { BrowserWindow, session } from "electron";
import { isHttpOrHttpsUrl } from "../../core/security";
import type {
  ExtractionBackendModule,
  ExtractionContext,
  ExtractionResult,
  ResolvedMediaSource,
} from "../types";
import {
  buildFallbackResult,
  classifyGenericFailure,
  discoverSources,
  sourceFromUrl,
} from "./generic";

const PROBE_TIMEOUT_MS = 9000;
const SETTLE_DELAY_MS = 1200;
// The page controls this string; cap it so a hostile document cannot hand
// the main process an arbitrarily large payload.
const MAX_RUNTIME_HTML_CHARS = 5 * 1024 * 1024;

export class BrowserProbeBackend implements ExtractionBackendModule {
  readonly id = "browser" as const;

  canHandle(_url: URL): boolean {
    return true;
  }

  async probe(url: string, _ctx: ExtractionContext): Promise<ExtractionResult | null> {
    if (!isHttpOrHttpsUrl(url)) {
      throw new Error("Browser probing only supports HTTP and HTTPS URLs.");
    }

    const partition = `fetchlane-probe:${process.pid}:${Date.now()}:${Math.random().toString(16).slice(2)}`;
    const isolatedSession = session.fromPartition(partition, { cache: false });
    let win: BrowserWindow | null = null;
    let probeContents: Electron.WebContents | null = null;

    const networkSources = new Map<string, ResolvedMediaSource>();
    let sourceCounter = 1;
    const rememberSource = (candidateUrl: string, contentType = "") => {
      const source = sourceFromUrl(candidateUrl, contentType, `browser-${sourceCounter}`);
      if (!source || networkSources.has(source.url)) return;
      networkSources.set(source.url, source);
      sourceCounter++;
    };

    const onBeforeRequest = (
      details: Electron.OnBeforeRequestListenerDetails,
      callback: (response: Electron.CallbackResponse) => void,
    ) => {
      const isNavigation =
        details.resourceType === "mainFrame" || details.resourceType === "subFrame";
      callback({
        cancel: isNavigation && !isHttpOrHttpsUrl(details.url),
      });
    };
    const onHeaders = (
      details: Electron.OnHeadersReceivedListenerDetails,
      callback: (response: Electron.HeadersReceivedResponse) => void,
    ) => {
      const contentTypeHeader = details.responseHeaders?.["content-type"]?.[0]
        ?? details.responseHeaders?.["Content-Type"]?.[0]
        ?? "";
      rememberSource(details.url, contentTypeHeader.toLowerCase());
      callback({ cancel: false, responseHeaders: details.responseHeaders });
    };
    const onWillDownload = (event: Electron.Event) => event.preventDefault();
    const onWillAttachWebview = (event: Electron.Event) => event.preventDefault();
    const onWillFrameNavigate = (
      event: Electron.Event<Electron.WebContentsWillFrameNavigateEventParams>,
    ) => {
      if (!isHttpOrHttpsUrl(event.url)) event.preventDefault();
    };
    const onWillRedirect = (
      event: Electron.Event<Electron.WebContentsWillRedirectEventParams>,
    ) => {
      if (!isHttpOrHttpsUrl(event.url)) event.preventDefault();
    };

    try {
      isolatedSession.setPermissionCheckHandler(() => false);
      isolatedSession.setPermissionRequestHandler(
        (_contents, _permission, callback) => callback(false),
      );
      isolatedSession.setDevicePermissionHandler(() => false);
      isolatedSession.webRequest.onBeforeRequest(onBeforeRequest);
      isolatedSession.webRequest.onHeadersReceived(onHeaders);
      isolatedSession.on("will-download", onWillDownload);

      win = new BrowserWindow({
        show: false,
        webPreferences: {
          sandbox: true,
          session: isolatedSession,
          contextIsolation: true,
          nodeIntegration: false,
          webviewTag: false,
          webSecurity: true,
          disableDialogs: true,
        },
      });
      probeContents = win.webContents;
      probeContents.setWindowOpenHandler(() => ({ action: "deny" }));
      probeContents.on("will-attach-webview", onWillAttachWebview);
      probeContents.on("will-frame-navigate", onWillFrameNavigate);
      probeContents.on("will-redirect", onWillRedirect);

      await loadWithTimeout(win, url);
      await delay(SETTLE_DELAY_MS);
      const evaluatedHtml = await withTimeout(
        probeContents.executeJavaScript(
          `(document.documentElement?.outerHTML ?? '').slice(0, ${MAX_RUNTIME_HTML_CHARS})`,
          true,
        ),
        PROBE_TIMEOUT_MS,
        "Browser probe timed out while reading the rendered page.",
      );
      const runtimeHtml = typeof evaluatedHtml === "string" ? evaluatedHtml : "";
      const runtimeUrl = probeContents.getURL() || url;
      const domSources = discoverSources(runtimeHtml, runtimeUrl);
      for (const source of domSources) {
        if (!networkSources.has(source.url)) {
          networkSources.set(source.url, {
            ...source,
            formatId: source.formatId ?? `browser-${sourceCounter++}`,
          });
        }
      }
      const sources = [...networkSources.values()];
      if (!sources.length) {
        throw classifyGenericFailure(runtimeHtml);
      }

      const title = probeContents.getTitle();
      const result = buildFallbackResult(url, runtimeUrl, sources[0], {
        title: title?.trim() || null,
        thumbnail: null,
        extraSources: sources.slice(1),
      });
      return {
        ...result,
        backend: "browser",
        capability: {
          kind: "fallback",
          backend: "browser",
          reason: "Fetchlane rendered the page in Chromium and discovered media requests at runtime.",
        },
        warnings: [
          "Browser-assisted probing was needed because static probing did not find a usable source.",
          ...result.warnings,
        ],
      };
    } finally {
      if (probeContents && !probeContents.isDestroyed()) {
        probeContents.removeListener("will-attach-webview", onWillAttachWebview);
        probeContents.removeListener("will-frame-navigate", onWillFrameNavigate);
        probeContents.removeListener("will-redirect", onWillRedirect);
      }
      isolatedSession.webRequest.onBeforeRequest(null);
      isolatedSession.webRequest.onHeadersReceived(null);
      isolatedSession.removeListener("will-download", onWillDownload);
      if (win && !win.isDestroyed()) win.destroy();

      isolatedSession.setPermissionCheckHandler(null);
      isolatedSession.setPermissionRequestHandler(null);
      isolatedSession.setDevicePermissionHandler(null);
      await Promise.allSettled([
        isolatedSession.clearStorageData(),
        isolatedSession.clearCache(),
        isolatedSession.closeAllConnections(),
      ]);
    }
  }
}

async function loadWithTimeout(win: BrowserWindow, url: string): Promise<void> {
  await withTimeout(
    win.loadURL(url, {
      userAgent: "Fetchlane/1.0 (+browser-probe)",
    }),
    PROBE_TIMEOUT_MS,
    "Browser probe timed out while loading the page.",
  );
}

async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      clearTimeout(timer);
      resolve();
    }, ms);
  });
}
