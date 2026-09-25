import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import type { LookupFunction } from "node:net";
import { Agent, type Dispatcher } from "undici";
import { isPublicIpAddress } from "../core/host-security";

type DnsLookup = typeof dnsLookup;

export function createSafeLookup(
  lookup: DnsLookup = dnsLookup,
): LookupFunction {
  return (hostname, options, callback) => {
    lookup(
      hostname,
      {
        family: options.family,
        hints: options.hints,
        all: true,
        order: options.order ?? "verbatim",
      },
      (error, addresses) => {
        if (error) {
          callback(error, "", 0);
          return;
        }
        if (
          addresses.length === 0 ||
          addresses.some(({ address }) => !isPublicIpAddress(address))
        ) {
          callback(blockedAddressError(hostname), "", 0);
          return;
        }
        if (options.all) {
          callback(null, addresses);
          return;
        }
        const selected = addresses[0] as LookupAddress;
        callback(null, selected.address, selected.family);
      },
    );
  };
}

export function createSafeDispatcher(): Dispatcher {
  return new Agent({ connect: { lookup: createSafeLookup() } });
}

function blockedAddressError(hostname: string): NodeJS.ErrnoException {
  return Object.assign(
    new Error(`Blocked private network address for ${hostname}.`),
    { code: "EACCES" },
  );
}
