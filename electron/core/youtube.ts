export function isYouTubeUrl(value: string): boolean {
  const hostname = URL.parse(value)?.hostname.toLowerCase();
  if (!hostname) return false;
  return (
    hostname === "youtu.be" ||
    hostname === "youtube.com" ||
    hostname.endsWith(".youtube.com") ||
    hostname === "youtube-nocookie.com" ||
    hostname.endsWith(".youtube-nocookie.com")
  );
}
