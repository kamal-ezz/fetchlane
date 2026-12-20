// Apply at log ingestion and again at export for jobs saved by older builds.
// Never change the URL or headers actually passed to the downloader.
export function redactDiagnostics(text: string): string {
  return text
    .replace(/(https?:\/\/)[^\s/?#]*@/gi, "$1[redacted]@")
    .replace(/(https?:\/\/[^\s?#]*)[?#][^\s]*/gi, "$1?[redacted]")
    .replace(
      /(?:--add-headers(?:=|[ \t]+)|\b(?:proxy-authorization|authorization|cookie|set-cookie|x-api-key|x-auth-token)["']?[ \t]*:)[^\r\n]*/gi,
      "[header redacted]",
    );
}
