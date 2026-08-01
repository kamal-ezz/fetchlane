import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const MAX_PROBE_URL_LENGTH = 8 * 1024;
const PROBE_DNS_TIMEOUT_MS = 5_000;
const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".arpa",
];

type HostResolver = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<readonly { address: string; family: number }[]>;

const IPV4_BLOCKS: readonly [number, number][] = [
  [0x00000000, 8],
  [0x0a000000, 8],
  [0x64400000, 10],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0xac100000, 12],
  [0xc0000000, 24],
  [0xc0000200, 24],
  [0xc0586300, 24],
  [0xc0a80000, 16],
  [0xc6120000, 15],
  [0xc6336400, 24],
  [0xcb007100, 24],
  [0xe0000000, 4],
  [0xf0000000, 4],
];

const IPV6_BLOCKS: readonly [bigint, number][] = [
  [0n, 128],
  [1n, 128],
  [0x64ff9b00010000000000000000000000n, 48],
  [0x01000000000000000000000000000000n, 64],
  [0x20010002000000000000000000000000n, 48],
  [0x20010db8000000000000000000000000n, 32],
  [0xfc000000000000000000000000000000n, 7],
  [0xfe800000000000000000000000000000n, 10],
  [0xff000000000000000000000000000000n, 8],
];

function normalizedHostname(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
}

function ipv4Number(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map(Number);
  if (octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return null;
  }
  return (
    ((octets[0] << 24) >>> 0) +
    (octets[1] << 16) +
    (octets[2] << 8) +
    octets[3]
  ) >>> 0;
}

function ipv6Number(address: string): bigint | null {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) {
    const ipv4 = ipv4Number(mapped[1]);
    return ipv4 === null ? null : 0xffff00000000n + BigInt(ipv4);
  }

  const halves = address.toLowerCase().split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || missing < 0) return null;
  const groups = [...left, ...Array(missing).fill("0"), ...right];
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) {
    return null;
  }
  return groups.reduce((value, group) => (value << 16n) + BigInt(`0x${group}`), 0n);
}

function matchesIpv4Block(value: number, network: number, prefix: number): boolean {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (value & mask) >>> 0 === (network & mask) >>> 0;
}

function matchesIpv6Block(value: bigint, network: bigint, prefix: number): boolean {
  const shift = BigInt(128 - prefix);
  return value >> shift === network >> shift;
}

export function isPublicIpAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const value = ipv4Number(address);
    return value !== null && !IPV4_BLOCKS.some(([network, prefix]) =>
      matchesIpv4Block(value, network, prefix),
    );
  }
  if (family === 6) {
    const value = ipv6Number(address);
    if (value === null) return false;
    const mappedPrefix = value >> 32n;
    if (mappedPrefix === 0xffffn) {
      const mapped = Number(value & 0xffffffffn);
      return !IPV4_BLOCKS.some(([network, prefix]) =>
        matchesIpv4Block(mapped, network, prefix),
      );
    }
    return !IPV6_BLOCKS.some(([network, prefix]) =>
      matchesIpv6Block(value, network, prefix),
    );
  }
  return false;
}

export function parseProbeUrl(value: string): URL {
  if (value.length > MAX_PROBE_URL_LENGTH) {
    throw new Error("URL is too long.");
  }
  if (value !== value.trim() || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error("URL contains invalid whitespace or control characters.");
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("Enter a complete HTTP or HTTPS URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only HTTP and HTTPS URLs can be probed.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URLs containing usernames or passwords are blocked.");
  }

  const hostname = normalizedHostname(parsed);
  if (!hostname) throw new Error("URL must include a hostname.");
  if (
    hostname === "localhost" ||
    (!isIP(hostname) && !hostname.includes(".")) ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    throw new Error("Local and private network URLs are blocked.");
  }
  if (isIP(hostname) && !isPublicIpAddress(hostname)) {
    throw new Error("Local and private network URLs are blocked.");
  }
  return parsed;
}

export async function assertSafeProbeUrl(
  value: string,
  resolveHost: HostResolver = lookup,
): Promise<string> {
  const parsed = parseProbeUrl(value);
  const hostname = normalizedHostname(parsed);
  if (!isIP(hostname)) {
    let addresses: readonly { address: string; family: number }[];
    try {
      addresses = await resolveWithTimeout(
        resolveHost(hostname, { all: true, verbatim: true }),
      );
    } catch {
      throw new Error("The URL hostname could not be resolved.");
    }
    if (!addresses.length) throw new Error("The URL hostname could not be resolved.");
    if (addresses.some(({ address }) => !isPublicIpAddress(address))) {
      throw new Error("The URL resolves to a local or private network address.");
    }
  }
  return parsed.toString();
}

async function resolveWithTimeout<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("DNS lookup timed out.")),
      PROBE_DNS_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
