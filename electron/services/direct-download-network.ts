import { Agent, type Dispatcher } from "undici";
import {
  parseDirectProxyUrl,
  parseDirectRateLimit,
} from "../core/direct-network";
import { DirectDownloadError } from "./direct-download-error";
import { createSafeLookup } from "./safe-network";

export { supportsNativeDirectNetwork } from "../core/direct-network";

export interface DirectDownloadNetwork {
  dispatcher: Dispatcher;
  throttle(byteLength: number, signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}

export async function createDirectDownloadNetwork(
  rateLimit: string,
  proxy: string,
): Promise<DirectDownloadNetwork> {
  const bytesPerSecond = parseDirectRateLimit(rateLimit);
  const proxyUrl = parseDirectProxyUrl(proxy);
  if (proxyUrl) {
    throw new DirectDownloadError(
      "Custom proxies must use the guarded yt-dlp engine.",
      false,
    );
  }
  const lookup = createSafeLookup();
  const dispatcher: Dispatcher = new Agent({ connect: { lookup } });
  const limiter = bytesPerSecond
    ? new AggregateRateLimiter(bytesPerSecond)
    : null;
  return {
    dispatcher,
    throttle: (byteLength, signal) =>
      limiter?.throttle(byteLength, signal) ?? Promise.resolve(),
    close: () => dispatcher.destroy(),
  };
}

class AggregateRateLimiter {
  private nextGrantAt = performance.now();

  constructor(private readonly bytesPerSecond: number) {}

  async throttle(byteLength: number, signal: AbortSignal): Promise<void> {
    if (byteLength <= 0) return;
    const now = performance.now();
    const grantAt =
      Math.max(now, this.nextGrantAt) +
      (byteLength / this.bytesPerSecond) * 1000;
    this.nextGrantAt = grantAt;
    while (grantAt > performance.now()) {
      await abortableDelay(
        Math.min(grantAt - performance.now(), 60_000),
        signal,
      );
    }
  }
}

function abortableDelay(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, delayMs);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}
