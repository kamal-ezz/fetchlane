import type { lookup as dnsLookup } from "node:dns";
import * as http from "node:http";
import * as net from "node:net";
import type { LookupFunction } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createSafeLookup } from "../services/safe-network";
import {
  startSafeProxy,
  type ProxyFailure,
  type SafeProxy,
} from "../services/safe-proxy";

const proxies: SafeProxy[] = [];

afterEach(async () => {
  await Promise.all(proxies.splice(0).map((proxy) => proxy.close()));
});

describe("safe proxy", () => {
  it("blocks private targets for HTTP and CONNECT traffic", async () => {
    const proxy = await startSafeProxy(
      createSafeLookup(resolvedLookup([{ address: "127.0.0.1", family: 4 }])),
    );
    proxies.push(proxy);

    await expect(proxyHttpStatus(proxy.url, "blocked.example")).resolves.toBe(
      502,
    );
    await expect(
      proxyConnectStatus(proxy.url, "blocked.example"),
    ).resolves.toBe(502);
  });

  it("blocks private IP literals, which never reach the safe lookup", async () => {
    const internal = http.createServer((_request, response) =>
      response.end("internal service"),
    );
    await listen(internal);
    const { port } = internal.address() as net.AddressInfo;
    const proxy = await startSafeProxy();
    proxies.push(proxy);
    try {
      await expect(
        proxyHttpStatus(proxy.url, `127.0.0.1:${port}`),
      ).resolves.toBe(502);
      await expect(
        proxyHttpStatus(proxy.url, `[::ffff:127.0.0.1]:${port}`),
      ).resolves.toBe(502);
      await expect(
        proxyConnectStatus(proxy.url, "127.0.0.1", port),
      ).resolves.toBe(502);
      await expect(proxyConnectStatus(proxy.url, "[::1]", port)).resolves.toBe(
        502,
      );
    } finally {
      await closeServer(internal);
    }
  });

  it("reports why a tagged tunnel failed instead of only answering 502", async () => {
    const failures: ProxyFailure[] = [];
    const proxy = await startSafeProxy(
      createSafeLookup(resolvedLookup([{ address: "127.0.0.1", family: 4 }])),
      (failure) => failures.push(failure),
    );
    proxies.push(proxy);

    await expect(
      proxyConnectStatus(proxy.urlFor("", "job-1"), "blocked.example"),
    ).resolves.toBe(502);

    expect(failures).toEqual([
      {
        tag: "job-1",
        target: "blocked.example:443",
        reason: expect.stringContaining("Blocked private network address"),
      },
    ]);
  });

  it("keeps untagged direct routes credential-free", async () => {
    const proxy = await startSafeProxy();
    proxies.push(proxy);

    expect(proxy.urlFor("")).toBe(proxy.url);
    expect(new URL(proxy.urlFor("", "../bad tag")).username).toBe("");
  });

  it("pins an upstream proxy request to the resolved public target", async () => {
    let requestedTarget = "";
    const upstream = http.createServer();
    upstream.on("connect", (request, socket) => {
      requestedTarget = request.url ?? "";
      socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    });
    await listen(upstream);
    const upstreamAddress = upstream.address();
    if (!upstreamAddress || typeof upstreamAddress === "string") {
      throw new Error("Upstream proxy did not start");
    }
    const lookup: LookupFunction = (hostname, options, callback) => {
      const address = hostname === "proxy.example" ? "127.0.0.1" : "8.8.8.8";
      if (options.all) callback(null, [{ address, family: 4 }]);
      else callback(null, address, 4);
    };
    const proxy = await startSafeProxy(lookup);
    proxies.push(proxy);

    const routedUrl = proxy.urlFor(
      `http://proxy.example:${upstreamAddress.port}`,
    );
    await expect(proxyConnectStatus(routedUrl, "media.example")).resolves.toBe(
      502,
    );
    expect(requestedTarget).toBe("8.8.8.8:443");
    await closeServer(upstream);
  });
});

function resolvedLookup(
  addresses: Array<{ address: string; family: 4 | 6 }>,
): typeof dnsLookup {
  return ((_hostname, _options, callback) => {
    callback(null, addresses);
  }) as typeof dnsLookup;
}

function proxyHttpStatus(proxyUrl: string, hostname: string): Promise<number> {
  const proxy = new URL(proxyUrl);
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: proxy.hostname,
        port: proxy.port,
        path: `http://${hostname}/video`,
        headers: proxyAuthorization(proxy),
      },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      },
    );
    request.once("error", reject);
    request.end();
  });
}

function proxyConnectStatus(
  proxyUrl: string,
  hostname: string,
  port = 443,
): Promise<number> {
  const proxy = new URL(proxyUrl);
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(Number(proxy.port), proxy.hostname);
    let response = "";
    socket.once("connect", () => {
      const authorization = proxyAuthorization(proxy);
      socket.write(
        `CONNECT ${hostname}:${port} HTTP/1.1\r\nHost: ${hostname}:${port}\r\n${authorization["Proxy-Authorization"] ? `Proxy-Authorization: ${authorization["Proxy-Authorization"]}\r\n` : ""}\r\n`,
      );
    });
    socket.on("data", (chunk) => {
      response += chunk.toString();
    });
    socket.once("end", () => {
      resolve(Number(/^HTTP\/1\.1 (\d+)/.exec(response)?.[1] ?? 0));
    });
    socket.once("error", reject);
  });
}

function proxyAuthorization(proxy: URL): Record<string, string> {
  if (!proxy.username) return {};
  const credentials = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
  return {
    "Proxy-Authorization": `Basic ${Buffer.from(credentials).toString("base64")}`,
  };
}

function listen(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
