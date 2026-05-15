import { BrowserWindow, session } from "electron";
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

export class BrowserProbeBackend implements ExtractionBackendModule {
  readonly id = "browser" as const;

  canHandle(_url: URL): boolean {
    return true;
  }

  async probe(url: string, _ctx: ExtractionContext): Promise<ExtractionResult | null> {
    const partition = `fetchlane-probe:${process.pid}:${Date.now()}:${Math.random().toString(16).slice(2)}`;
    const isolatedSession = session.fromPartition(partition, { cache: false });
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
        partition,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    const networkSources = new Map<string, ResolvedMediaSource>();
    let sourceCounter = 1;
    const rememberSource = (candidateUrl: string, contentType = "") => {
      const source = sourceFromUrl(candidateUrl, contentType, `browser-${sourceCounter}`);
      if (!source || networkSources.has(source.url)) return;
      networkSources.set(source.url, source);
      sourceCounter++;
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

    isolatedSession.webRequest.onHeadersReceived(onHeaders);

    try {
      await loadWithTimeout(win, url);
      await delay(SETTLE_DELAY_MS);
      const runtimeHtml = await win.webContents.executeJavaScript(
        "document.documentElement?.outerHTML ?? ''",
        true,
      ) as string;
      const runtimeUrl = win.webContents.getURL() || url;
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

      const title = win.webContents.getTitle();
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
      isolatedSession.webRequest.onHeadersReceived(null);
      if (!win.isDestroyed()) {
        win.destroy();
      }
      await isolatedSession.clearStorageData().catch(() => undefined);
    }
  }
}

async function loadWithTimeout(win: BrowserWindow, url: string): Promise<void> {
  await Promise.race([
    win.loadURL(url, {
      userAgent: "Fetchlane/1.0 (+browser-probe)",
    }),
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("Browser probe timed out while loading the page.")), PROBE_TIMEOUT_MS);
    }),
  ]);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
