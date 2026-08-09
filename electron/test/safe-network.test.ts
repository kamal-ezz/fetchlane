import type { lookup as dnsLookup } from "node:dns";
import type { LookupFunction } from "node:net";
import { describe, expect, it } from "vitest";
import { createSafeLookup } from "../services/safe-network";

describe("safe network lookup", () => {
  it("rejects a hostname if any resolved address is private", async () => {
    const lookup = createSafeLookup(
      resolvedLookup([
        { address: "93.184.216.34", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ]),
    );

    await expect(lookupAll(lookup)).rejects.toThrow(
      "Blocked private network address",
    );
  });

  it("returns public addresses to the connection", async () => {
    const addresses = [
      { address: "93.184.216.34", family: 4 as const },
      { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 as const },
    ];
    const lookup = createSafeLookup(resolvedLookup(addresses));

    await expect(lookupAll(lookup)).resolves.toEqual(addresses);
  });
});

function resolvedLookup(
  addresses: Array<{ address: string; family: 4 | 6 }>,
): typeof dnsLookup {
  return ((_hostname, _options, callback) => {
    callback(null, addresses);
  }) as typeof dnsLookup;
}

function lookupAll(
  lookup: LookupFunction,
): Promise<Array<{ address: string; family: number }>> {
  return new Promise((resolve, reject) => {
    lookup("media.example", { all: true }, (error, addresses) => {
      if (error) reject(error);
      else resolve(addresses);
    });
  });
}
