import { describe, expect, it, vi } from "vitest";
import { scanHtml, scanPage, type PageFetcher } from "../../extract/page-scan";

const PAGE = "https://site.test/watch/1";

describe("scanHtml", () => {
  it("finds video and source elements, resolving relative URLs", () => {
    const scan = scanHtml(
      `<video src="/media/clip.mp4"></video>
       <video><source src='stream/master.m3u8' type="application/x-mpegURL"></video>`,
      PAGE,
    );

    expect(scan.media).toEqual([
      {
        url: "https://site.test/watch/stream/master.m3u8",
        kind: "hls",
        source: "video-tag",
        pageUrl: PAGE,
      },
      {
        url: "https://site.test/media/clip.mp4",
        kind: "file",
        source: "video-tag",
        pageUrl: PAGE,
      },
    ]);
  });

  it("reads Open Graph video metadata and decodes entities", () => {
    const scan = scanHtml(
      `<meta property="og:title" content="Clip &amp; Co">
       <meta property="og:video:secure_url" content="https://cdn.test/v.mp4?a=1&amp;b=2">`,
      PAGE,
    );

    expect(scan.title).toBe("Clip & Co");
    expect(scan.media.map((m) => m.url)).toEqual([
      "https://cdn.test/v.mp4?a=1&b=2",
    ]);
  });

  it("reads JSON-LD contentUrl and follows embedUrl as a frame", () => {
    const scan = scanHtml(
      `<script type="application/ld+json">
        {"@graph": [{"@type": "VideoObject",
          "contentUrl": "https://cdn.test/a.mpd",
          "embedUrl": "https://player.test/e/1"}]}
      </script>`,
      PAGE,
    );

    expect(scan.media).toMatchObject([{ kind: "dash", source: "json-ld" }]);
    expect(scan.frames).toEqual(["https://player.test/e/1"]);
  });

  it("pulls stream URLs out of inline scripts, including escaped JSON", () => {
    const scan = scanHtml(
      `<script>player.setup({file: "https:\\/\\/cdn.test\\/hls\\/index.m3u8?t=9"})</script>
       <script>var poster = "https://cdn.test/poster.jpg";</script>`,
      PAGE,
    );

    expect(scan.media).toEqual([
      {
        url: "https://cdn.test/hls/index.m3u8?t=9",
        kind: "hls",
        source: "script",
        pageUrl: PAGE,
      },
    ]);
  });

  it("collects iframes, ignoring non-HTTP sources", () => {
    const scan = scanHtml(
      `<iframe src="//player.test/embed/7"></iframe>
       <iframe data-src="javascript:alert(1)"></iframe>
       <iframe src="about:blank"></iframe>`,
      PAGE,
    );

    expect(scan.frames).toEqual(["https://player.test/embed/7"]);
    expect(scan.media).toEqual([]);
  });

  it("ranks markup above script matches and removes duplicates", () => {
    const scan = scanHtml(
      `<script>load("https://cdn.test/v.mp4")</script>
       <video src="https://cdn.test/v.mp4"></video>`,
      PAGE,
    );

    expect(scan.media).toEqual([
      expect.objectContaining({ source: "video-tag" }),
    ]);
  });

  it("skips creatives named after standard ad sizes", () => {
    const scan = scanHtml(
      `<video src="https://ads.test/970x90%20%5Bregion%5D.webm"></video>
       <video src="https://ads.test/banner_300x250.mp4"></video>
       <video src="https://cdn.test/ep1_1920x1080.mp4"></video>`,
      PAGE,
    );

    expect(scan.media.map((m) => m.url)).toEqual([
      "https://cdn.test/ep1_1920x1080.mp4",
    ]);
  });

  it("falls back to the document title", () => {
    expect(scanHtml("<title>\n  Episode  1 </title>", PAGE).title).toBe(
      "Episode 1",
    );
    expect(scanHtml("<p>nothing</p>", PAGE).title).toBeNull();
  });
});

describe("scanPage", () => {
  it("follows embedded players and records the frame as the referer", async () => {
    const pages: Record<string, string> = {
      [PAGE]: `<title>Show</title><iframe src="https://player.test/e/1"></iframe>`,
      "https://player.test/e/1": `<script>src:"https://cdn.test/m.m3u8"</script>`,
    };
    const fetchPage = vi.fn<PageFetcher>(async (url) =>
      pages[url] ? { html: pages[url], url } : null,
    );

    const scan = await scanPage(PAGE, fetchPage);

    expect(scan.title).toBe("Show");
    expect(scan.media).toEqual([
      {
        url: "https://cdn.test/m.m3u8",
        kind: "hls",
        source: "script",
        pageUrl: "https://player.test/e/1",
      },
    ]);
    expect(fetchPage).toHaveBeenCalledWith("https://player.test/e/1", PAGE);
  });

  it("stops at the depth and page limits and survives fetch errors", async () => {
    const fetchPage = vi.fn<PageFetcher>(async (url) => {
      if (url.endsWith("/boom")) throw new Error("network down");
      const n = Number(url.split("/").pop()) || 0;
      return {
        html: `<iframe src="https://site.test/${n + 1}"></iframe><iframe src="/boom"></iframe>`,
        url,
      };
    });

    await scanPage("https://site.test/0", fetchPage, { maxDepth: 2 });

    const fetched = fetchPage.mock.calls.map(([url]) => url);
    expect(fetched).toContain("https://site.test/2");
    expect(fetched).not.toContain("https://site.test/3");
  });
});
