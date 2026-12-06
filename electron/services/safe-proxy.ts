import { randomBytes } from "node:crypto";
import type { LookupAddress } from "node:dns";
import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";
import type { AddressInfo, LookupFunction } from "node:net";
import type { Duplex } from "node:stream";
import { isBlockedHostname } from "../shared/host-security";
import { parseProxyUrl } from "../shared/proxy-url";
import { CONNECT_OPTIONS, createSafeLookup } from "./safe-network";

export interface SafeProxy {
  url: string;
  urlFor(upstreamProxy: string, tag?: string): string;
  close(): Promise<void>;
}

// The proxy answers failed connections with a bare 502, so yt-dlp never sees
// why; failures are reported here instead, tagged with the requesting job.
export interface ProxyFailure {
  tag: string | null;
  target: string;
  reason: string;
}

export type ProxyFailureListener = (failure: ProxyFailure) => void;

interface ProxyRoute {
  upstream: URL | null;
  valid: boolean;
  fail: (target: string, reason: unknown) => void;
}

// Routes without an upstream proxy still need credentials to carry a tag.
const DIRECT_ROUTE_TOKEN = "direct";
const ROUTE_TAG_RE = /^[A-Za-z0-9-]{1,64}$/;
const BLOCKED_TARGET = "blocked private network address";

export async function startSafeProxy(
  lookup: LookupFunction = createSafeLookup(),
  onFailure: ProxyFailureListener = () => {},
): Promise<SafeProxy> {
  const httpAgent = new http.Agent({ lookup, ...CONNECT_OPTIONS });
  const httpsAgent = new https.Agent({ lookup, ...CONNECT_OPTIONS });
  const upstreamByToken = new Map<string, URL>();
  const tokenByUpstream = new Map<string, string>();
  const server = http.createServer((request, response) => {
    void forwardRequest(
      request,
      response,
      routeForRequest(request, upstreamByToken, onFailure),
      lookup,
      httpAgent,
      httpsAgent,
    );
  });
  server.on("connect", (request, socket, head) => {
    void tunnelRequest(
      request,
      socket,
      head,
      routeForRequest(request, upstreamByToken, onFailure),
      lookup,
      httpAgent,
      httpsAgent,
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  server.unref();
  const address = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${address.port}`;
  return {
    url,
    urlFor(upstreamProxy, tag) {
      const upstream = parseProxyUrl(upstreamProxy);
      const routeTag = tag && ROUTE_TAG_RE.test(tag) ? tag : null;
      if (!upstream && !routeTag) return url;
      let token = DIRECT_ROUTE_TOKEN;
      if (upstream) {
        const key = upstream.toString();
        token =
          tokenByUpstream.get(key) ?? randomBytes(24).toString("base64url");
        tokenByUpstream.set(key, token);
        upstreamByToken.set(token, upstream);
      }
      const routedUrl = new URL(url);
      routedUrl.username = token;
      routedUrl.password = routeTag ?? "route";
      return routedUrl.toString();
    },
    close: () =>
      new Promise((resolve, reject) => {
        httpAgent.destroy();
        httpsAgent.destroy();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

async function forwardRequest(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  route: ProxyRoute,
  lookup: LookupFunction,
  httpAgent: http.Agent,
  httpsAgent: https.Agent,
): Promise<void> {
  if (!route.valid) {
    respondWithError(response, 407, "Proxy route rejected.");
    return;
  }
  let target: URL;
  try {
    target = parseProxyTarget(request.url);
  } catch {
    respondWithError(response, 400, "Invalid proxy target.");
    return;
  }
  // Node only runs the safe lookup for names, never for an address given
  // directly, so a private IP literal has to be refused here.
  if (isBlockedHostname(target.hostname)) {
    route.fail(target.host, BLOCKED_TARGET);
    respondWithError(response, 502, "Proxy target was blocked.");
    return;
  }

  const headers = forwardedHeaders(request.headers, target.host);
  let requestUrl = target;
  let requestPath: string | undefined;
  let { transport, agent } = transportFor(target, httpAgent, httpsAgent);
  if (route.upstream) {
    const address = await resolveTargetAddress(
      target.hostname,
      target.host,
      route,
      lookup,
    );
    if (!address) {
      respondWithError(response, 502, "Proxy target was blocked.");
      return;
    }
    requestUrl = route.upstream;
    requestPath = targetUrlForAddress(target, address);
    ({ transport, agent } = transportFor(
      route.upstream,
      httpAgent,
      httpsAgent,
    ));
    addUpstreamAuthorization(headers, route.upstream);
  }

  const options: http.RequestOptions = {
    method: request.method,
    headers,
    agent,
  };
  if (requestPath) options.path = requestPath;
  const upstreamRequest = transport.request(
    requestUrl,
    options,
    (upstreamResponse) => {
      response.writeHead(
        upstreamResponse.statusCode ?? 502,
        upstreamResponse.statusMessage,
        upstreamResponse.headers,
      );
      upstreamResponse.pipe(response);
    },
  );
  upstreamRequest.on("error", (error) => {
    route.fail(target.host, error);
    if (response.headersSent) {
      response.destroy();
      return;
    }
    respondWithError(response, 502, "Proxy request failed.");
  });
  request.on("error", () => upstreamRequest.destroy());
  request.pipe(upstreamRequest);
}

async function tunnelRequest(
  request: http.IncomingMessage,
  socket: Duplex,
  head: Buffer,
  route: ProxyRoute,
  lookup: LookupFunction,
  httpAgent: http.Agent,
  httpsAgent: https.Agent,
): Promise<void> {
  if (!route.valid) {
    socket.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
    return;
  }
  const target = parseTunnelTarget(request.url);
  if (!target) {
    socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    return;
  }
  const targetLabel = `${target.host}:${target.port}`;
  // As for plain requests: an IP literal never reaches the safe lookup.
  if (isBlockedHostname(target.host)) {
    route.fail(targetLabel, BLOCKED_TARGET);
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    return;
  }
  if (!route.upstream) {
    const upstream = net.createConnection({
      ...target,
      lookup,
      ...CONNECT_OPTIONS,
    });
    connectTunnel(socket, head, upstream, (error) =>
      route.fail(targetLabel, error),
    );
    return;
  }

  const address = await resolveTargetAddress(
    target.host,
    targetLabel,
    route,
    lookup,
  );
  if (!address) {
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    return;
  }
  const authority = `${urlHost(address)}:${target.port}`;
  const headers: http.OutgoingHttpHeaders = { Host: authority };
  addUpstreamAuthorization(headers, route.upstream);
  const { transport, agent } = transportFor(
    route.upstream,
    httpAgent,
    httpsAgent,
  );
  const proxyRequest = transport.request(route.upstream, {
    method: "CONNECT",
    path: authority,
    headers,
    agent,
  });
  proxyRequest.on("connect", (proxyResponse, upstream, upstreamHead) => {
    if (proxyResponse.statusCode !== 200) {
      route.fail(
        targetLabel,
        `upstream proxy answered ${proxyResponse.statusCode} ${proxyResponse.statusMessage ?? ""}`.trim(),
      );
      upstream.destroy();
      socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      return;
    }
    pipeTunnel(socket, upstream, head, upstreamHead);
    socket.once("error", () => upstream.destroy());
  });
  proxyRequest.once("error", (error) => {
    route.fail(targetLabel, error);
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
  });
  socket.once("error", () => proxyRequest.destroy());
  proxyRequest.end();
}

function connectTunnel(
  socket: Duplex,
  head: Buffer,
  upstream: net.Socket,
  onError: (error: Error) => void,
) {
  upstream.once("connect", () => {
    pipeTunnel(socket, upstream, head);
  });
  upstream.once("error", (error) => {
    onError(error);
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
  });
  socket.once("error", () => upstream.destroy());
}

function pipeTunnel(
  socket: Duplex,
  upstream: Duplex,
  head: Buffer,
  upstreamHead?: Buffer,
): void {
  socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
  if (upstreamHead && upstreamHead.length > 0) socket.write(upstreamHead);
  if (head.length > 0) upstream.write(head);
  upstream.pipe(socket);
  socket.pipe(upstream);
}

function transportFor(
  url: URL,
  httpAgent: http.Agent,
  httpsAgent: https.Agent,
) {
  return url.protocol === "https:"
    ? { transport: https, agent: httpsAgent }
    : { transport: http, agent: httpAgent };
}

async function resolveTargetAddress(
  hostname: string,
  targetLabel: string,
  route: ProxyRoute,
  lookup: LookupFunction,
): Promise<string | null> {
  try {
    return await resolvePublicAddress(hostname, lookup);
  } catch (error: unknown) {
    route.fail(targetLabel, error);
    return null;
  }
}

function routeForRequest(
  request: http.IncomingMessage,
  upstreamByToken: ReadonlyMap<string, URL>,
  onFailure: ProxyFailureListener,
): ProxyRoute {
  const route = (
    upstream: URL | null,
    valid: boolean,
    tag: string | null = null,
  ): ProxyRoute => ({
    upstream,
    valid,
    fail: (target, reason) =>
      onFailure({ tag, target, reason: failureReason(reason) }),
  });
  const authorization = request.headers["proxy-authorization"];
  if (!authorization) return route(null, true);
  const credentials = basicCredentials(authorization);
  if (!credentials) return route(null, false);
  const tag = ROUTE_TAG_RE.test(credentials.password)
    ? credentials.password
    : null;
  if (credentials.username === DIRECT_ROUTE_TOKEN)
    return route(null, true, tag);
  const upstream = upstreamByToken.get(credentials.username);
  return upstream ? route(upstream, true, tag) : route(null, false);
}

function basicCredentials(
  authorization: string,
): { username: string; password: string } | null {
  const match = /^Basic\s+([A-Za-z0-9+/]+=*)$/i.exec(authorization);
  if (!match) return null;
  try {
    const decoded = Buffer.from(match[1], "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    return separator < 0
      ? { username: decoded, password: "" }
      : {
          username: decoded.slice(0, separator),
          password: decoded.slice(separator + 1),
        };
  } catch {
    return null;
  }
}

function failureReason(reason: unknown): string {
  // Node reports a connection that ran out of addresses to try as an
  // ETIMEDOUT with an empty message; the per-address errors are nested.
  if (reason instanceof AggregateError && reason.errors.length) {
    return reason.errors.map(failureReason).join("; ");
  }
  if (reason instanceof Error && !reason.message) {
    const { code, address, port } = reason as NodeJS.ErrnoException & {
      address?: string;
      port?: number;
    };
    return `${code ?? "error"}${address ? ` connecting to ${address}${port ? `:${port}` : ""}` : ""}`;
  }
  if (reason instanceof Error) {
    const code = (reason as NodeJS.ErrnoException).code;
    return code && !reason.message.includes(code)
      ? `${code}: ${reason.message}`
      : reason.message;
  }
  return reason ? String(reason) : "unknown error";
}

function forwardedHeaders(
  source: http.IncomingHttpHeaders,
  host: string,
): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = { ...source, host };
  delete headers["proxy-authorization"];
  delete headers["proxy-connection"];
  return headers;
}

function addUpstreamAuthorization(
  headers: http.OutgoingHttpHeaders,
  upstream: URL,
): void {
  if (!upstream.username && !upstream.password) return;
  const credentials = `${decodeURIComponent(upstream.username)}:${decodeURIComponent(upstream.password)}`;
  headers["proxy-authorization"] =
    `Basic ${Buffer.from(credentials).toString("base64")}`;
}

function parseProxyTarget(value: string | undefined): URL {
  const target = new URL(value ?? "");
  if (
    (target.protocol !== "http:" && target.protocol !== "https:") ||
    target.username ||
    target.password
  ) {
    throw new Error("unsupported target");
  }
  target.hash = "";
  return target;
}

function parseTunnelTarget(
  authority: string | undefined,
): { host: string; port: number } | null {
  if (!authority) return null;
  try {
    const target = new URL(`http://${authority}`);
    const port = Number(target.port || 443);
    if (
      !target.hostname ||
      target.username ||
      target.password ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65_535
    ) {
      return null;
    }
    return { host: target.hostname.replace(/^\[|\]$/g, ""), port };
  } catch {
    return null;
  }
}

async function resolvePublicAddress(
  hostname: string,
  lookup: LookupFunction,
): Promise<string> {
  const addresses = await new Promise<string | LookupAddress[]>(
    (resolve, reject) =>
      lookup(hostname.replace(/^\[|\]$/g, ""), { all: true }, (error, found) =>
        error ? reject(error) : resolve(found),
      ),
  );
  if (typeof addresses === "string") return addresses;
  if (addresses.length === 0) throw new Error("No address found");
  return addresses[0].address;
}

function targetUrlForAddress(target: URL, address: string): string {
  const port = target.port ? `:${target.port}` : "";
  return `${target.protocol}//${urlHost(address)}${port}${target.pathname}${target.search}`;
}

function urlHost(host: string): string {
  return host.includes(":") ? `[${host}]` : host;
}

function respondWithError(
  response: http.ServerResponse,
  status: number,
  message: string,
): void {
  response.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(message);
}
