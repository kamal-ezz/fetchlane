import { probeFetch } from "./probe-http";

const MAX_THUMBNAIL_BYTES = 1024 * 1024;
const MAX_CONCURRENT_THUMBNAILS = 4;
const MAX_QUEUED_THUMBNAILS = 256;
const MAX_CACHED_THUMBNAILS = 100;
const MAX_CACHED_THUMBNAIL_BYTES = 20 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

type ThumbnailFetcher = (url: string) => Promise<string>;

interface QueuedThumbnail {
  url: string;
  resolve(value: string): void;
  reject(error: unknown): void;
}

export class ThumbnailLoader {
  private readonly cache = new Map<
    string,
    { dataUrl: string; byteLength: number }
  >();
  private readonly pending = new Map<string, Promise<string>>();
  private readonly queue: QueuedThumbnail[] = [];
  private active = 0;
  private cachedBytes = 0;

  constructor(
    private readonly fetchThumbnail: ThumbnailFetcher,
    private readonly maxConcurrent = MAX_CONCURRENT_THUMBNAILS,
    private readonly maxQueued = MAX_QUEUED_THUMBNAILS,
    private readonly maxCached = MAX_CACHED_THUMBNAILS,
    private readonly maxCachedBytes = MAX_CACHED_THUMBNAIL_BYTES,
  ) {}

  load(url: string): Promise<string> {
    const cached = this.cache.get(url);
    if (cached) {
      this.cache.delete(url);
      this.cache.set(url, cached);
      return Promise.resolve(cached.dataUrl);
    }
    const existing = this.pending.get(url);
    if (existing) return existing;
    if (this.queue.length >= this.maxQueued) {
      return Promise.reject(new Error("Thumbnail queue is full."));
    }

    const operation = new Promise<string>((resolve, reject) => {
      this.queue.push({ url, resolve, reject });
      this.drain();
    });
    this.pending.set(url, operation);
    void operation.then(
      (dataUrl) => this.remember(url, dataUrl),
      () => this.pending.delete(url),
    );
    return operation;
  }

  // Caches a loaded thumbnail, evicting the least recently used over limits.
  private remember(url: string, dataUrl: string): void {
    this.pending.delete(url);
    const byteLength = Buffer.byteLength(dataUrl);
    this.cache.set(url, { dataUrl, byteLength });
    this.cachedBytes += byteLength;
    while (
      this.cache.size > this.maxCached ||
      this.cachedBytes > this.maxCachedBytes
    ) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cachedBytes -= this.cache.get(oldest)?.byteLength ?? 0;
      this.cache.delete(oldest);
    }
  }

  private drain(): void {
    while (this.active < this.maxConcurrent) {
      const queued = this.queue.shift();
      if (!queued) return;
      this.active++;
      void this.fetchThumbnail(queued.url)
        .then(queued.resolve, queued.reject)
        .finally(() => {
          this.active--;
          this.drain();
        });
    }
  }
}

const thumbnailLoader = new ThumbnailLoader(fetchThumbnailDataUrl);

export function loadThumbnailDataUrl(url: string): Promise<string> {
  return thumbnailLoader.load(url);
}

async function fetchThumbnailDataUrl(url: string): Promise<string> {
  const response = await probeFetch(url, {
    headers: {
      Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif",
      "User-Agent": "Fetchlane/1.0 (+thumbnail)",
    },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Thumbnail request failed with HTTP ${response.status}.`);
  }
  const contentType = response.headers
    .get("content-type")
    ?.split(";", 1)[0]
    ?.trim()
    .toLowerCase();
  if (!contentType || !ALLOWED_IMAGE_TYPES.has(contentType)) {
    await response.body?.cancel();
    throw new Error("Thumbnail response was not a supported image.");
  }
  const bytes = await readThumbnailBytes(response);
  return `data:${contentType};base64,${bytes.toString("base64")}`;
}

async function readThumbnailBytes(response: Response): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Thumbnail response was empty.");
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    byteLength += value.byteLength;
    if (byteLength > MAX_THUMBNAIL_BYTES) {
      await reader.cancel();
      throw new Error("Thumbnail response was too large.");
    }
    chunks.push(value);
  }
  if (byteLength === 0) throw new Error("Thumbnail response was empty.");
  return Buffer.concat(chunks, byteLength);
}
