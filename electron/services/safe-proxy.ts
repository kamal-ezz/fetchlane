import { randomBytes } from "node:crypto";
import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";
import type { AddressInfo, LookupFunction } from "node:net";
import type { Duplex } from "node:stream";
import { parseDirectProxyUrl } from "../core/direct-network";
import { createSafeLookup } from "./safe-network";

export interface SafeProxy {
  url: string;
  urlFor(upstreamProxy: string): string;
  close(): Promise<void>;
}

interface ProxyRoute {
  upstream: URL | null;
  valid: boolean;
}

export async function startSafeProxy(
  lookup: LookupFunction = createSafeLookup(),
): Promise<SafeProxy> {
  const httpAgent = new http.Agent({ lookup });
  const httpsAgent = new https.Agent({ lookup });
  const upstreamByToken = new Map<string, URL>();
  const tokenByUpstream = new Map<string, string>();
  const server = http.createServer((request, response) => {
    void forwardRequest(
      request,
      response,
      routeForRequest(request, upstreamByToken),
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
      routeForRequest(request, upstreamByToken),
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
    urlFor(upstreamProxy) {
      const upstream = parseDirectProxyUrl(upstreamProxy);
      if (!upstream) return url;
      const key = upstream.toString();
      let token = tokenByUpstream.get(key);
      if (!token) {
        token = randomBytes(24).toString("base64url");
        tokenByUpstream.set(key, token);
        upstreamByToken.set(token, upstream);
      }
      const routedUrl = new URL(url);
      routedUrl.username = token;
      routedUrl.password = "route";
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

  const headers = forwardedHeaders(request.headers, target.host);
  let requestUrl = target;
  let requestPath: string | undefined;
  let transport = target.protocol === "https:" ? https : http;
  let agent = target.protocol === "https:" ? httpsAgent : httpAgent;
  if (route.upstream) {
    const address = await resolvePublicAddress(target.hostname, lookup).catch(
      () => null,
    );
    if (!address) {
      respondWithError(response, 502, "Proxy target was blocked.");
      return;
    }
    requestUrl = route.upstream;
    requestPath = targetUrlForAddress(target, address);
    transport = route.upstream.protocol === "https:" ? https : http;
    agent = route.upstream.protocol === "https:" ? httpsAgent : httpAgent;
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
  upstreamRequest.on("error", () => {
    if (!response.headersSent) {
      respondWithError(response, 502, "Proxy request failed.");
    } else {
      response.destroy();
    }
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
  if (!route.upstream) {
    const upstream = net.createConnection({ ...target, lookup });
    connectTunnel(socket, head, upstream);
    return;
  }

  const address = await resolvePublicAddress(target.host, lookup).catch(
    () => null,
  );
  if (!address) {
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    return;
  }
  const authority = `${urlHost(address)}:${target.port}`;
  const headers: http.OutgoingHttpHeaders = { Host: authority };
  addUpstreamAuthorization(headers, route.upstream);
  const transport = route.upstream.protocol === "https:" ? https : http;
  const proxyRequest = transport.request(route.upstream, {
    method: "CONNECT",
    path: authority,
    headers,
    agent: route.upstream.protocol === "https:" ? httpsAgent : httpAgent,
  });
  proxyRequest.on("connect", (proxyResponse, upstream, upstreamHead) => {
    if (proxyResponse.statusCode !== 200) {
      upstream.destroy();
      socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      return;
    }
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (upstreamHead.length > 0) socket.write(upstreamHead);
    if (head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
    socket.once("error", () => upstream.destroy());
  });
  proxyRequest.once("error", () => {
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
  });
  socket.once("error", () => proxyRequest.destroy());
  proxyRequest.end();
}

function connectTunnel(socket: Duplex, head: Buffer, upstream: net.Socket) {
  upstream.once("connect", () => {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.once("error", () => {
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
  });
  socket.once("error", () => upstream.destroy());
}

function routeForRequest(
  request: http.IncomingMessage,
  upstreamByToken: ReadonlyMap<string, URL>,
): ProxyRoute {
  const authorization = request.headers["proxy-authorization"];
  if (!authorization) return { upstream: null, valid: true };
  const token = basicUsername(authorization);
  const upstream = token ? upstreamByToken.get(token) : undefined;
  return upstream
    ? { upstream, valid: true }
    : { upstream: null, valid: false };
}

function basicUsername(authorization: string): string | null {
  const match = /^Basic\s+([A-Za-z0-9+/]+=*)$/i.exec(authorization);
  if (!match) return null;
  try {
    return Buffer.from(match[1], "base64").toString("utf8").split(":", 1)[0];
  } catch {
    return null;
  }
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

function resolvePublicAddress(
  hostname: string,
  lookup: LookupFunction,
): Promise<string> {
  return new Promise((resolve, reject) => {
    lookup(
      hostname.replace(/^\[|\]$/g, ""),
      { all: true },
      (error, addresses) => {
        if (error) reject(error);
        else if (typeof addresses === "string") resolve(addresses);
        else if (addresses.length === 0) reject(new Error("No address found"));
        else {
          const selected = addresses[0];
          resolve(selected.address);
        }
      },
    );
  });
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
