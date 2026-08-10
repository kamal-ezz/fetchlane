import type { YtdlpCookieProvider } from "../../services/ytdlp";
import { sealRequestContext } from "../../services/request-context";
import type { ResolvedMediaSource } from "../types";

export type NativeCookieProvider = YtdlpCookieProvider;

export async function pageHeaders(
  provider: NativeCookieProvider | undefined,
  url: string,
  extra: Readonly<Record<string, string>> = {},
): Promise<Record<string, string>> {
  const headers = { ...extra };
  if (!provider) return headers;
  const cookies = await provider(url);
  const value = cookies
    .filter(
      (cookie) =>
        cookie.name &&
        !/[;\r\n\0]/.test(cookie.name) &&
        !/[\r\n\0]/.test(cookie.value),
    )
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
  if (value) headers.Cookie = value;
  return headers;
}

export async function sourceWithContext(
  source: ResolvedMediaSource,
  provider: NativeCookieProvider | undefined,
  referer: string,
  userAgent: string,
): Promise<ResolvedMediaSource> {
  const headers = await pageHeaders(provider, source.url, {
    Referer: referer,
    "User-Agent": userAgent,
  });
  const requestContext = sealRequestContext(source.url, headers);
  return requestContext ? { ...source, requestContext } : source;
}
