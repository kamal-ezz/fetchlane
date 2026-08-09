import {
  DEFAULT_NETWORK_OPTIONS,
  MAX_CONCURRENT_FRAGMENTS,
  MAX_NETWORK_RETRIES,
  type NetworkOptions,
} from "../../services/manager.types";
import {
  asNonNegativeInt,
  asPositiveInt,
  asRecord,
  asLimitedString,
  hasOwn,
  rejectUnknownFields,
} from "./primitives";
import { parseDirectProxyUrl } from "../direct-network";

const NETWORK_OPTION_KEYS = new Set([
  "rateLimit",
  "retries",
  "concurrentFragments",
  "proxy",
]);

export function validatePartialNetworkOptions(
  value: unknown,
): Partial<NetworkOptions> | null {
  if (value === null) return null;
  const raw = asRecord(value, "networkOptions");
  rejectUnknownFields(raw, "networkOptions", NETWORK_OPTION_KEYS);
  const result: Partial<NetworkOptions> = {};
  if (hasOwn(raw, "rateLimit")) {
    result.rateLimit = asLimitedString(
      raw.rateLimit,
      "networkOptions.rateLimit",
      256,
    ).trim();
  }
  if (hasOwn(raw, "retries")) {
    result.retries = asNonNegativeInt(
      raw.retries,
      "networkOptions.retries",
      MAX_NETWORK_RETRIES,
    );
  }
  if (hasOwn(raw, "concurrentFragments")) {
    result.concurrentFragments = asPositiveInt(
      raw.concurrentFragments,
      "networkOptions.concurrentFragments",
      MAX_CONCURRENT_FRAGMENTS,
    );
  }
  if (hasOwn(raw, "proxy")) {
    result.proxy = validatedProxy(raw.proxy, "networkOptions.proxy");
  }
  return result;
}

export function validateNetworkOptions(value: unknown): NetworkOptions {
  const raw = asRecord(value, "Network options");
  rejectUnknownFields(raw, "networkOptions", NETWORK_OPTION_KEYS);
  return {
    rateLimit: asLimitedString(
      raw.rateLimit ?? DEFAULT_NETWORK_OPTIONS.rateLimit,
      "rateLimit",
      256,
    ).trim(),
    retries: asNonNegativeInt(
      raw.retries ?? DEFAULT_NETWORK_OPTIONS.retries,
      "retries",
      MAX_NETWORK_RETRIES,
    ),
    concurrentFragments: asPositiveInt(
      raw.concurrentFragments ?? DEFAULT_NETWORK_OPTIONS.concurrentFragments,
      "concurrentFragments",
      MAX_CONCURRENT_FRAGMENTS,
    ),
    proxy: validatedProxy(raw.proxy ?? DEFAULT_NETWORK_OPTIONS.proxy, "proxy"),
  };
}

function validatedProxy(value: unknown, name: string): string {
  const proxy = asLimitedString(value, name, 8 * 1024).trim();
  try {
    parseDirectProxyUrl(proxy);
    return proxy;
  } catch {
    throw new Error(`${name} must be an HTTP or HTTPS proxy URL`);
  }
}
