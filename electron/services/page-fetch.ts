import type { PageFetcher } from "../extract/page-scan";
import { probeFetch } from "./probe-http";

const MAX_PAGE_BYTES = 4 * 1024 * 1024;
// Many sites serve a stripped page, or none at all, to non-browser clients.
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

export const fetchHtmlPage: PageFetcher = async (url, referer, signal) => {
  const headers: Record<string, string> = {
    Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
    "User-Agent": BROWSER_USER_AGENT,
  };
  if (referer) headers.Referer = referer;
  const response = await probeFetch(url, { headers }, signal);
  const contentType = response.headers.get("content-type")?.toLowerCase();
  if (!response.ok || !contentType?.includes("html")) {
    await response.body?.cancel();
    return null;
  }
  return { html: await readBoundedText(response), url: response.url || url };
};

async function readBoundedText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const remaining = MAX_PAGE_BYTES - byteLength;
    chunks.push(
      value.byteLength > remaining ? value.slice(0, remaining) : value,
    );
    byteLength += Math.min(value.byteLength, remaining);
    // A truncated page still holds its markup up to the cut, which is enough.
    if (byteLength >= MAX_PAGE_BYTES) {
      await reader.cancel();
      break;
    }
  }
  return Buffer.concat(chunks, byteLength).toString("utf8");
}
