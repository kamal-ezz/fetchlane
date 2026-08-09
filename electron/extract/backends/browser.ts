import { BrowserWindow } from "electron";
import { isHttpOrHttpsUrl } from "../../core/security";
import { assertSafeProbeUrl, parseProbeUrl } from "../../core/url-security";
import {
  pickRequestContextHeaders,
  sealRequestContext,
} from "../../services/request-context";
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
  mediaResponseSize,
  sourceFromUrl,
} from "./generic";
import {
  enrichDirectSourceSizes,
  enrichRenderedSources,
  parseRenderedMedia,
  renderedDuration,
  type RenderedMediaMetadata,
} from "../rendered-media";
import { probeDirectDownloadSource } from "../../services/direct-download-http";
import { createSafeDispatcher } from "../../services/safe-network";
import { openRequestContext } from "../../services/request-context";
import { detectDocumentRestriction } from "../classify";
import { getBuiltinBrowserSession } from "../../services/builtin-browser-session";

const PROBE_TIMEOUT_MS = 9000;
const SETTLE_DELAY_MS = 1200;
const BLOCK_SETTLE_DELAY_MS = 2000;
const MAX_BLOCK_SETTLES = 2;
const MAX_RUNTIME_HTML_CHARS = 5 * 1024 * 1024;
const MAX_TRACKED_REQUESTS = 512;
const sourceProbeDispatcher = createSafeDispatcher();

type RenderedPage = {
  html: string;
  url: string;
  title: string | null;
  media: RenderedMediaMetadata[];
};

type SourceCollector = {
  add(
    url: string,
    contentType?: string,
    requestHeaders?: Readonly<Record<string, string>>,
    filesize?: number | null,
  ): void;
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

    const isolatedSession = getBuiltinBrowserSession();
    const sources = createSourceCollector();
    let win: BrowserWindow | null = null;
    let disposeSessionGuards = () => {};
    let disposeWindowGuards = () => {};

    try {
      win = createProbeWindow(isolatedSession);
      disposeSessionGuards = guardSession(
        isolatedSession,
        sources,
        win.webContents.id,
      );
      disposeWindowGuards = guardWebContents(win.webContents);
      await loadWithTimeout(win, url);
      await delay(SETTLE_DELAY_MS);
      let page = await readRenderedPage(win, url);
      for (let settle = 0; settle < MAX_BLOCK_SETTLES; settle++) {
        sources.merge(discoverSources(page.html, page.url));
        if (sources.values().length || !isBlockedPage(page.html)) break;
        await delay(BLOCK_SETTLE_DELAY_MS);
        page = await readRenderedPage(win, url);
      }
      sources.merge(discoverSources(page.html, page.url));
      const renderedSources = enrichRenderedSources(
        sources.values(),
        page.media,
      );
      const enrichedSources = await enrichDirectSourceSizes(
        renderedSources,
        probeSourceSize,
      );
      return browserFallbackResult(url, page, enrichedSources);
    } finally {
      disposeWindowGuards();
      if (win && !win.isDestroyed()) win.destroy();
      disposeSessionGuards();
    }
  }
}

export async function hydrateBrowserSession(
  url: string,
  signal?: AbortSignal,
): Promise<void> {
  const safeUrl = await assertSafeProbeUrl(url);
  signal?.throwIfAborted();
  const win = createProbeWindow(getBuiltinBrowserSession());
  const disposeWindowGuards = guardWebContents(win.webContents);
  try {
    await withAbort(loadWithTimeout(win, safeUrl), signal);
    await withAbort(delay(SETTLE_DELAY_MS), signal);
  } finally {
    disposeWindowGuards();
    if (!win.isDestroyed()) win.destroy();
  }
}

async function probeSourceSize(
  source: ResolvedMediaSource,
): Promise<number | null> {
  try {
    const requestContext = openRequestContext(
      source.requestContext,
      source.url,
    );
    const result = await probeDirectDownloadSource(
      source.url,
      AbortSignal.timeout(6_000),
      requestContext,
      sourceProbeDispatcher,
    );
    return result.totalBytes;
  } catch {
    return null;
  }
}

function createSourceCollector(): SourceCollector {
  const sources = new Map<string, ResolvedMediaSource>();
  let nextFormatId = 1;

  const add = (
    url: string,
    contentType = "",
    requestHeaders: Readonly<Record<string, string>> = {},
    filesize: number | null = null,
  ) => {
    const source = sourceFromUrl(url, contentType, `browser-${nextFormatId}`);
    if (!source) return;
    const requestContext = sealRequestContext(source.url, requestHeaders);
    const existing = sources.get(source.url);
    if (existing) {
      const nextRequestContext = existing.requestContext ?? requestContext;
      const nextFilesize = existing.filesize ?? filesize ?? undefined;
      if (
        nextRequestContext !== existing.requestContext ||
        nextFilesize !== existing.filesize
      ) {
        sources.set(source.url, {
          ...existing,
          requestContext: nextRequestContext ?? undefined,
          filesize: nextFilesize,
        });
      }
      return;
    }
    if (requestContext) source.requestContext = requestContext;
    if (filesize !== null) source.filesize = filesize;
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
  webContentsId: number,
): () => void {
  const requestHeaders = new Map<number, Record<string, string>>();
  const onBeforeSendHeaders = (
    details: Electron.OnBeforeSendHeadersListenerDetails,
    callback: (response: Electron.BeforeSendResponse) => void,
  ) => {
    if (details.webContentsId !== webContentsId) {
      callback({ cancel: false, requestHeaders: details.requestHeaders });
      return;
    }
    requestHeaders.set(
      details.id,
      pickRequestContextHeaders(details.requestHeaders),
    );
    if (requestHeaders.size > MAX_TRACKED_REQUESTS) {
      const oldestId = requestHeaders.keys().next().value;
      if (oldestId !== undefined) requestHeaders.delete(oldestId);
    }
    callback({ cancel: false, requestHeaders: details.requestHeaders });
  };
  const onHeaders = (
    details: Electron.OnHeadersReceivedListenerDetails,
    callback: (response: Electron.HeadersReceivedResponse) => void,
  ) => {
    if (details.webContentsId !== webContentsId) {
      callback({ cancel: false, responseHeaders: details.responseHeaders });
      return;
    }
    if (details.statusCode < 200 || details.statusCode >= 300) {
      requestHeaders.delete(details.id);
      callback({ cancel: false, responseHeaders: details.responseHeaders });
      return;
    }
    const contentType =
      details.responseHeaders?.["content-type"]?.[0] ??
      details.responseHeaders?.["Content-Type"]?.[0] ??
      "";
    sources.add(
      details.url,
      contentType.toLowerCase(),
      requestHeaders.get(details.id),
      mediaResponseSize(
        responseHeader(details.responseHeaders, "content-range"),
        responseHeader(details.responseHeaders, "content-length"),
      ),
    );
    requestHeaders.delete(details.id);
    callback({ cancel: false, responseHeaders: details.responseHeaders });
  };
  isolatedSession.webRequest.onBeforeSendHeaders(onBeforeSendHeaders);
  isolatedSession.webRequest.onHeadersReceived(onHeaders);

  return () => {
    isolatedSession.webRequest.onBeforeSendHeaders(null);
    isolatedSession.webRequest.onHeadersReceived(null);
  };
}

function responseHeader(
  headers: Record<string, string[]> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const match = Object.entries(headers).find(
    ([headerName]) => headerName.toLowerCase() === name,
  );
  return match?.[1]?.[0];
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

async function readRenderedPage(
  win: BrowserWindow,
  requestedUrl: string,
): Promise<RenderedPage> {
  const contents = win.webContents;
  const evaluatedPage: unknown = await withTimeout(
    contents.executeJavaScript(
      `JSON.stringify({html:(document.documentElement?.outerHTML??'').slice(0,${MAX_RUNTIME_HTML_CHARS}),media:[...document.querySelectorAll('video,audio')].map(element=>({kind:element.tagName.toLowerCase(),urls:[element.currentSrc,element.src,...[...element.querySelectorAll('source')].map(source=>source.src)].filter(Boolean),width:element.videoWidth??null,height:element.videoHeight??null,duration:Number.isFinite(element.duration)?element.duration:null,mediaType:[...element.querySelectorAll('source')].map(source=>source.type).find(Boolean)??null}))})`,
      true,
    ),
    PROBE_TIMEOUT_MS,
    "Browser probe timed out while reading the rendered page.",
  );
  const evaluated = parseRenderedPayload(evaluatedPage);

  return {
    html: evaluated.html,
    url: contents.getURL() || requestedUrl,
    title: contents.getTitle().trim() || null,
    media: evaluated.media,
  };
}

function isBlockedPage(html: string): boolean {
  return detectDocumentRestriction(html.toLowerCase()) === "blocked";
}

function parseRenderedPayload(value: unknown): {
  html: string;
  media: RenderedMediaMetadata[];
} {
  if (typeof value !== "string") return { html: "", media: [] };
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { html: "", media: [] };
    }
    const record = parsed as Record<string, unknown>;
    return {
      html: typeof record.html === "string" ? record.html : "",
      media: parseRenderedMedia(record.media),
    };
  } catch {
    return { html: "", media: [] };
  }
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
    duration: renderedDuration(page.media),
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

async function loadWithTimeout(win: BrowserWindow, url: string): Promise<void> {
  await withTimeout(
    win.loadURL(url),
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

function withAbort<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return operation;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    void operation.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", onAbort);
    });
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
