import {
  ExtractionFailure,
  pickBestFailure,
  type ExtractionBackendModule,
  type ExtractionContext,
  type ExtractionResult,
} from "../types";
import {
  buildFallbackResult,
  classifyGenericFailure,
  discoverSources,
  sanitizeCandidate,
} from "./generic";
import { probeFetch, readBodyCapped } from "../http";

const SCRIPT_FETCH_LIMIT = 6;
const AJAX_URL_RE =
  /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*["']([^"']*Ajax[^"']*)["']/gi;
const INLINE_SCRIPT_RE = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
const SCRIPT_SRC_RE = /<script\b[^>]*src=["']([^"']+)["'][^>]*><\/script>/gi;
const AJAX_BLOCK_RE = /\$\.ajax\s*\(\s*\{([\s\S]{0,1500}?)\}\s*\)/gi;
const SERVER_URL_RE =
  /url\s*:\s*(?:([A-Za-z_$][A-Za-z0-9_$]*)\s*\+\s*)?["']([^"'#?]*Server\.php(?:\?[^"']*)?)["']/i;
const DATA_FIELD_RE =
  /([A-Za-z0-9_$-]+)\s*:\s*\$\((?:this|[^)]*)\)\.data\(\s*["']([^"']+)["']\s*\)/gi;
const IFRAME_SRC_RE = /<iframe\b[^>]*src=["']([^"']+)["'][^>]*>/gi;
const EMBED_ITEM_CLASS_RE = /\bserver--item\b/i;

interface ServerItem {
  attrs: Record<string, string>;
  label: string | null;
}

interface AjaxPattern {
  endpoint: string;
  fieldMap: Record<string, string>;
}

interface AjaxProbePage {
  html: string;
  pageUrl: string;
  items: ServerItem[];
  pattern: AjaxPattern;
}

interface AjaxProbeState {
  warnings: string[];
  failures: ExtractionFailure[];
}

export class AjaxEmbedProbeBackend implements ExtractionBackendModule {
  readonly id = "ajax" as const;

  canHandle(_url: URL): boolean {
    return true;
  }

  async probe(
    url: string,
    ctx: ExtractionContext,
  ): Promise<ExtractionResult | null> {
    const page = await loadAjaxProbePage(url);
    if (!page) return null;
    const state: AjaxProbeState = {
      warnings: [
        `Detected ${page.items.length} server option${page.items.length === 1 ? "" : "s"} and followed the page's AJAX player flow.`,
      ],
      failures: [],
    };

    for (const item of page.items) {
      const result = await probeServerItem(url, page, item, ctx, state);
      if (result) return result;
    }

    throwAjaxProbeFailure(state);
  }
}

async function loadAjaxProbePage(url: string): Promise<AjaxProbePage | null> {
  const response = await probeFetch(url, {
    headers: { "User-Agent": "Fetchlane/1.0 (+ajax-probe)" },
  });
  if (!response.ok) {
    throw new Error(`AJAX probe failed with HTTP ${response.status}.`);
  }

  const html = await readBodyCapped(response);
  const pageUrl = response.url || url;
  const items = extractServerItems(html);
  if (!items.length) return null;

  const pattern = await discoverAjaxPattern(html, pageUrl);
  if (!pattern) return null;

  return { html, pageUrl, items, pattern };
}

async function probeServerItem(
  requestedUrl: string,
  page: AjaxProbePage,
  item: ServerItem,
  ctx: ExtractionContext,
  state: AjaxProbeState,
): Promise<ExtractionResult | null> {
  const requestBody = buildRequestBody(item, page.pattern.fieldMap);
  if (!requestBody) return null;
  const embedResponse = await probeFetch(page.pattern.endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Origin: new URL(page.pageUrl).origin,
      Referer: page.pageUrl,
      "User-Agent": "Fetchlane/1.0 (+ajax-probe)",
      "X-Requested-With": "XMLHttpRequest",
    },
    body: new URLSearchParams(requestBody),
  });
  if (!embedResponse.ok) {
    state.warnings.push(
      `Player endpoint returned HTTP ${embedResponse.status} for ${serverLabel(item)}.`,
    );
    return null;
  }

  const embedHtml = await readBodyCapped(embedResponse);
  const embedBaseUrl = embedResponse.url || page.pattern.endpoint;
  const direct = resolveDirectSource(
    requestedUrl,
    page.pattern.endpoint,
    item,
    embedHtml,
    embedBaseUrl,
    state.warnings,
  );
  if (direct) return direct;
  return probeEmbedFrames(
    requestedUrl,
    item,
    embedHtml,
    embedBaseUrl,
    ctx,
    state,
  );
}

function resolveDirectSource(
  requestedUrl: string,
  endpoint: string,
  item: ServerItem,
  embedHtml: string,
  embedBaseUrl: string,
  warnings: string[],
): ExtractionResult | null {
  const sources = discoverSources(embedHtml, embedBaseUrl);
  if (!sources.length) return null;
  const direct = buildFallbackResult(requestedUrl, embedBaseUrl, sources[0], {
    title: null,
    thumbnail: null,
    extraSources: sources.slice(1),
  });
  return {
    ...direct,
    backend: "ajax",
    capability: {
      kind: "fallback",
      backend: "ajax",
      reason:
        "Fetchlane followed the page's AJAX player flow and found downloadable media.",
    },
    warnings: [
      ...warnings,
      `Resolved media sources from ${serverLabel(item)} via ${endpoint}.`,
      ...direct.warnings,
    ],
  };
}

async function probeEmbedFrames(
  requestedUrl: string,
  item: ServerItem,
  embedHtml: string,
  embedBaseUrl: string,
  ctx: ExtractionContext,
  state: AjaxProbeState,
): Promise<ExtractionResult | null> {
  for (const iframeUrl of extractIframeUrls(embedHtml, embedBaseUrl)) {
    try {
      const nested = await ctx.probeNested(iframeUrl, {
        skipBackends: ["ajax"],
      });
      return {
        ...nested,
        requestedUrl,
        warnings: [
          ...state.warnings,
          `Resolved ${serverLabel(item)} to embed ${iframeUrl}.`,
          ...nested.warnings,
        ],
      };
    } catch (error) {
      if (error instanceof ExtractionFailure) state.failures.push(error);
      state.warnings.push(
        `Embed probe failed for ${serverLabel(item)}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  try {
    throw classifyGenericFailure(embedHtml);
  } catch (error) {
    if (error instanceof ExtractionFailure) state.failures.push(error);
  }
  return null;
}

function throwAjaxProbeFailure(state: AjaxProbeState): never {
  if (state.failures.length) {
    const best = pickBestFailure(state.failures);
    throw new ExtractionFailure(
      best.message,
      { ...best.capability, backend: "ajax" },
      [...state.warnings, ...best.warnings],
    );
  }

  throw new ExtractionFailure(
    "Fetchlane found AJAX-loaded player embeds, but none yielded a downloadable source.",
    {
      kind: "unsupported",
      reason:
        "The page exposes server-player embeds, but none resolved to a usable media source.",
      backend: "ajax",
    },
    state.warnings,
  );
}

export function extractServerItems(html: string): ServerItem[] {
  const items: ServerItem[] = [];
  for (const match of html.matchAll(/<li\b([^>]+)>([\s\S]*?)<\/li>/gi)) {
    const attrs = parseAttributes(match[1] ?? "");
    if (!EMBED_ITEM_CLASS_RE.test(attrs.class ?? "")) continue;
    items.push({
      attrs,
      label: normalizeSpace(stripTags(match[2] ?? "")) || null,
    });
  }
  return items;
}

export async function discoverAjaxPattern(
  html: string,
  pageUrl: string,
): Promise<AjaxPattern | null> {
  const ajaxBaseVars = new Map<string, string>();
  for (const match of html.matchAll(AJAX_URL_RE)) {
    ajaxBaseVars.set(match[1], match[2]);
  }

  const scriptBodies = [
    ...extractInlineScripts(html),
    ...(await fetchRelevantScripts(html, pageUrl)),
  ];

  for (const body of scriptBodies) {
    const pattern = findAjaxPatternInScript(body, pageUrl, ajaxBaseVars);
    if (pattern) return pattern;
  }

  const fallbackBase =
    ajaxBaseVars.get("MyAjaxURL") ?? [...ajaxBaseVars.values()][0];
  if (fallbackBase) {
    return {
      endpoint: new URL("Single/Server.php", fallbackBase).toString(),
      fieldMap: { id: "id", i: "server" },
    };
  }

  return null;
}

function findAjaxPatternInScript(
  script: string,
  pageUrl: string,
  ajaxBaseVars: ReadonlyMap<string, string>,
): AjaxPattern | null {
  for (const match of script.matchAll(AJAX_BLOCK_RE)) {
    const block = match[1] ?? "";
    const urlMatch = SERVER_URL_RE.exec(block);
    if (!urlMatch) continue;

    const variableName = urlMatch[1] ?? null;
    const rawEndpoint = urlMatch[2];
    const endpoint = resolveEndpoint(
      rawEndpoint,
      variableName,
      pageUrl,
      ajaxBaseVars,
    );
    if (!endpoint) continue;

    const fieldMap = extractFieldMap(block);
    return {
      endpoint,
      fieldMap: Object.keys(fieldMap).length
        ? fieldMap
        : { id: "id", i: "server" },
    };
  }
  return null;
}

function resolveEndpoint(
  rawEndpoint: string,
  variableName: string | null,
  pageUrl: string,
  ajaxBaseVars: ReadonlyMap<string, string>,
): string | null {
  try {
    if (variableName && ajaxBaseVars.has(variableName)) {
      return new URL(rawEndpoint, ajaxBaseVars.get(variableName)!).toString();
    }
    return new URL(rawEndpoint, pageUrl).toString();
  } catch {
    return null;
  }
}

function extractFieldMap(block: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const match of block.matchAll(DATA_FIELD_RE)) {
    fields[match[1]] = match[2];
  }
  return fields;
}

function buildRequestBody(
  item: ServerItem,
  fieldMap: Record<string, string>,
): Record<string, string> | null {
  const body: Record<string, string> = {};
  for (const [field, dataKey] of Object.entries(fieldMap)) {
    const value = item.attrs[`data-${dataKey}`] ?? item.attrs[dataKey] ?? null;
    if (!value) return null;
    body[field] = value;
  }
  return body;
}

async function fetchRelevantScripts(
  html: string,
  pageUrl: string,
): Promise<string[]> {
  const pageOrigin = new URL(pageUrl).origin;
  const scriptUrls = [...html.matchAll(SCRIPT_SRC_RE)]
    .map((match) => sanitizeCandidate(match[1], pageUrl))
    .filter((value): value is string => !!value)
    .filter((value) => {
      try {
        return new URL(value).origin === pageOrigin;
      } catch {
        return false;
      }
    })
    .slice(0, SCRIPT_FETCH_LIMIT);

  const responses = await Promise.all(
    scriptUrls.map(async (scriptUrl) => {
      try {
        const response = await probeFetch(scriptUrl, {
          headers: { "User-Agent": "Fetchlane/1.0 (+ajax-probe)" },
        });
        if (!response.ok) return null;
        return await readBodyCapped(response);
      } catch {
        return null;
      }
    }),
  );

  return responses.filter((value): value is string => !!value);
}

function extractInlineScripts(html: string): string[] {
  return [...html.matchAll(INLINE_SCRIPT_RE)]
    .map((match) => match[1] ?? "")
    .filter(Boolean);
}

function extractIframeUrls(html: string, baseUrl: string): string[] {
  const urls = new Set<string>();
  for (const match of html.matchAll(IFRAME_SRC_RE)) {
    const resolved = sanitizeCandidate(match[1], baseUrl);
    if (resolved) urls.add(resolved);
  }
  return [...urls];
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of raw.matchAll(
    /([:@A-Za-z0-9_-]+)\s*=\s*["']([^"']*)["']/g,
  )) {
    attrs[match[1]] = match[2];
  }
  return attrs;
}

function stripTags(value: string): string {
  return value.replace(/<[^>]+>/g, " ");
}

function normalizeSpace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function serverLabel(item: ServerItem): string {
  return item.label ? `server "${item.label}"` : "one server option";
}
