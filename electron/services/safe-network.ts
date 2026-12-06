import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import type { LookupFunction } from "node:net";
import type { Dispatcher } from "undici";
import { isPublicIpAddress } from "../shared/host-security";

type DnsLookup = typeof dnsLookup;

// Node tries a host's addresses one at a time and abandons each after 250ms
// by default. A handshake slower than that (a distant server, a congested
// link) is then dropped in favour of the next address, and on machines
// without IPv6 routing that one fails at once, so the whole connection
// errors with ETIMEDOUT even though IPv4 was about to connect.
export const CONNECT_OPTIONS = {
  autoSelectFamily: true,
  autoSelectFamilyAttemptTimeout: 2_000,
} as const;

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
      (error, addresses) =>
        answerSafely(
          { hostname, all: options.all, callback },
          error,
          addresses,
        ),
    );
  };
}

// Passes the addresses on only if every one of them is public.
function answerSafely(
  {
    hostname,
    all,
    callback,
  }: {
    hostname: string;
    all?: boolean;
    callback: Parameters<LookupFunction>[2];
  },
  error: NodeJS.ErrnoException | null,
  addresses: LookupAddress[],
): void {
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
  if (all) {
    callback(null, addresses);
    return;
  }
  const selected = addresses[0] as LookupAddress;
  callback(null, selected.address, selected.family);
}

export async function createSafeDispatcher(): Promise<Dispatcher> {
  const { Agent } = await import("undici");
  return new Agent({
    connect: { lookup: createSafeLookup(), ...CONNECT_OPTIONS },
  });
}

function blockedAddressError(hostname: string): NodeJS.ErrnoException {
  return Object.assign(
    new Error(`Blocked private network address for ${hostname}.`),
    { code: "EACCES" },
  );
}
