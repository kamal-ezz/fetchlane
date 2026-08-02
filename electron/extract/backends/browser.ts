import { BrowserWindow, session } from "electron";
import { isHttpOrHttpsUrl } from "../../core/security";
import { assertSafeProbeUrl, parseProbeUrl } from "../../core/url-security";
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
const MAX_RUNTIME_HTML_CHARS = 5 * 1024 * 1024;

type RenderedPage = {
  html: string;
  url: string;
  title: string | null;
};

type SourceCollector = {
  add(url: string, contentType?: string): void;
  merge(sources: readonly ResolvedMediaSource[]): void;
  values(): ResolvedMediaSource[];
};

export class BrowserProbeBackend implements ExtractionBackendModule {
  readonly id = "browser" as const;

  canHandle(_url: URL): boolean {
    return true;
  }

  async probe(
    url: string,
    _ctx: ExtractionContext,
  ): Promise<ExtractionResult | null> {
    if (!isHttpOrHttpsUrl(url)) {
      throw new Error("Browser probing only supports HTTP and HTTPS URLs.");
    }

    const isolatedSession = createIsolatedSession();
    const sources = createSourceCollector();
    const disposeSessionGuards = guardSession(isolatedSession, sources);
    let win: BrowserWindow | null = null;
    let disposeWindowGuards = () => {};

    try {
      win = createProbeWindow(isolatedSession);
      disposeWindowGuards = guardWebContents(win.webContents);
      const page = await renderPage(win, url);
      sources.merge(discoverSources(page.html, page.url));
      return browserFallbackResult(url, page, sources.values());
    } finally {
      disposeWindowGuards();
      if (win && !win.isDestroyed()) win.destroy();
      disposeSessionGuards();
      await clearProbeSession(isolatedSession);
    }
  }
}

function createIsolatedSession(): Electron.Session {
  const partition = `fetchlane-probe:${process.pid}:${Date.now()}:${Math.random().toString(16).slice(2)}`;
  return session.fromPartition(partition, { cache: false });
}

function createSourceCollector(): SourceCollector {
  const sources = new Map<string, ResolvedMediaSource>();
  let nextFormatId = 1;

  const add = (url: string, contentType = "") => {
    const source = sourceFromUrl(url, contentType, `browser-${nextFormatId}`);
    if (!source || sources.has(source.url)) return;
    sources.set(source.url, source);
    nextFormatId++;
  };

  return {
    add,
    merge: (incoming) => {
      for (const source of incoming) {
        if (sources.has(source.url)) continue;
        sources.set(source.url, {
          ...source,
          formatId: source.formatId ?? `browser-${nextFormatId++}`,
        });
      }
    },
    values: () => [...sources.values()],
  };
}

function guardSession(
  isolatedSession: Electron.Session,
  sources: SourceCollector,
): () => void {
  const checkedHosts = new Map<string, Promise<string>>();
  const onBeforeRequest = (
    details: Electron.OnBeforeRequestListenerDetails,
    callback: (response: Electron.CallbackResponse) => void,
  ) => {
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
    const hostname = parsed.hostname;
    let check = checkedHosts.get(hostname);
    if (!check) {
      check = assertSafeProbeUrl(details.url);
      checkedHosts.set(hostname, check);
    }
    void check.then(
      () => callback({ cancel: false }),
      () => callback({ cancel: true }),
    );
  };
  const onHeaders = (
    details: Electron.OnHeadersReceivedListenerDetails,
    callback: (response: Electron.HeadersReceivedResponse) => void,
  ) => {
    const contentType =
      details.responseHeaders?.["content-type"]?.[0] ??
      details.responseHeaders?.["Content-Type"]?.[0] ??
      "";
    sources.add(details.url, contentType.toLowerCase());
    callback({ cancel: false, responseHeaders: details.responseHeaders });
  };
  const onWillDownload = (event: Electron.Event) => event.preventDefault();

  isolatedSession.setPermissionCheckHandler(() => false);
  isolatedSession.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  isolatedSession.setDevicePermissionHandler(() => false);
  isolatedSession.webRequest.onBeforeRequest(onBeforeRequest);
  isolatedSession.webRequest.onHeadersReceived(onHeaders);
  isolatedSession.on("will-download", onWillDownload);

  return () => {
    isolatedSession.webRequest.onBeforeRequest(null);
    isolatedSession.webRequest.onHeadersReceived(null);
    isolatedSession.removeListener("will-download", onWillDownload);
    isolatedSession.setPermissionCheckHandler(null);
    isolatedSession.setPermissionRequestHandler(null);
    isolatedSession.setDevicePermissionHandler(null);
  };
}

function createProbeWindow(isolatedSession: Electron.Session): BrowserWindow {
  return new BrowserWindow({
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
}

function guardWebContents(contents: Electron.WebContents): () => void {
  const blockNonHttpNavigation = (
    event: Electron.Event<Electron.WebContentsWillFrameNavigateEventParams>,
  ) => {
    try {
      parseProbeUrl(event.url);
    } catch {
      event.preventDefault();
    }
  };
  const blockRedirect = (
    event: Electron.Event<Electron.WebContentsWillRedirectEventParams>,
  ) => {
    try {
      parseProbeUrl(event.url);
    } catch {
      event.preventDefault();
    }
  };
  const blockWebview = (event: Electron.Event) => event.preventDefault();

  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-attach-webview", blockWebview);
  contents.on("will-frame-navigate", blockNonHttpNavigation);
  contents.on("will-redirect", blockRedirect);

  return () => {
    if (contents.isDestroyed()) return;
    contents.removeListener("will-attach-webview", blockWebview);
    contents.removeListener("will-frame-navigate", blockNonHttpNavigation);
    contents.removeListener("will-redirect", blockRedirect);
  };
}

async function renderPage(
  win: BrowserWindow,
  requestedUrl: string,
): Promise<RenderedPage> {
  await loadWithTimeout(win, requestedUrl);
  await delay(SETTLE_DELAY_MS);
  const contents = win.webContents;
  const evaluatedHtml = await withTimeout(
    contents.executeJavaScript(
      `(document.documentElement?.outerHTML ?? '').slice(0, ${MAX_RUNTIME_HTML_CHARS})`,
      true,
    ),
    PROBE_TIMEOUT_MS,
    "Browser probe timed out while reading the rendered page.",
  );

  return {
    html: typeof evaluatedHtml === "string" ? evaluatedHtml : "",
    url: contents.getURL() || requestedUrl,
    title: contents.getTitle().trim() || null,
  };
}

function browserFallbackResult(
  requestedUrl: string,
  page: RenderedPage,
  sources: ResolvedMediaSource[],
): ExtractionResult {
  if (!sources.length) throw classifyGenericFailure(page.html);

  const result = buildFallbackResult(requestedUrl, page.url, sources[0], {
    title: page.title,
    thumbnail: null,
    extraSources: sources.slice(1),
  });
  return {
    ...result,
    backend: "browser",
    capability: {
      kind: "fallback",
      backend: "browser",
      reason:
        "Fetchlane rendered the page in Chromium and discovered media requests at runtime.",
    },
    warnings: [
      "Browser-assisted probing was needed because static probing did not find a usable source.",
      ...result.warnings,
    ],
  };
}

async function clearProbeSession(
  isolatedSession: Electron.Session,
): Promise<void> {
  await Promise.allSettled([
    isolatedSession.clearStorageData(),
    isolatedSession.clearCache(),
    isolatedSession.closeAllConnections(),
  ]);
}

async function loadWithTimeout(win: BrowserWindow, url: string): Promise<void> {
  await withTimeout(
    win.loadURL(url, { userAgent: "Fetchlane/1.0 (+browser-probe)" }),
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
