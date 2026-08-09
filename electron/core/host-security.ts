export const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".arpa",
];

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
  [0n, 96],
  [0x0000000000000000ffff000000000000n, 96],
  [0x0064ff9b000000000000000000000000n, 96],
  [0x64ff9b00010000000000000000000000n, 48],
  [0x01000000000000000000000000000000n, 64],
  [0x20010002000000000000000000000000n, 48],
  [0x20010010000000000000000000000000n, 28],
  [0x20010020000000000000000000000000n, 28],
  [0x20010db8000000000000000000000000n, 32],
  [0x20020000000000000000000000000000n, 16],
  [0xfc000000000000000000000000000000n, 7],
  [0xfe800000000000000000000000000000n, 10],
  [0xfec00000000000000000000000000000n, 10],
  [0xff000000000000000000000000000000n, 8],
];

export function normalizedHostname(hostname: string): string {
  return hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase();
}

export function ipv4Number(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value >>> 0;
}

export function ipv6Number(address: string): bigint | null {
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
  if (
    groups.length !== 8 ||
    groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))
  ) {
    return null;
  }
  return groups.reduce(
    (value, group) => (value << 16n) + BigInt(`0x${group}`),
    0n,
  );
}

export function ipFamily(address: string): 0 | 4 | 6 {
  if (ipv4Number(address) !== null) return 4;
  return ipv6Number(address) === null ? 0 : 6;
}

function matchesIpv4Block(
  value: number,
  network: number,
  prefix: number,
): boolean {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (value & mask) >>> 0 === (network & mask) >>> 0;
}

function matchesIpv6Block(
  value: bigint,
  network: bigint,
  prefix: number,
): boolean {
  const shift = BigInt(128 - prefix);
  return value >> shift === network >> shift;
}

export function isPublicIpAddress(address: string): boolean {
  const family = ipFamily(address);
  if (family === 4) {
    const value = ipv4Number(address);
    return (
      value !== null &&
      !IPV4_BLOCKS.some(([network, prefix]) =>
        matchesIpv4Block(value, network, prefix),
      )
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

export function isBlockedHostname(rawHostname: string): boolean {
  const hostname = normalizedHostname(rawHostname);
  if (!hostname) return true;
  if (
    hostname === "localhost" ||
    (ipFamily(hostname) === 0 && !hostname.includes(".")) ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    return true;
  }
  return ipFamily(hostname) !== 0 && !isPublicIpAddress(hostname);
}
