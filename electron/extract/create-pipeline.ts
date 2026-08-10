import { AjaxEmbedProbeBackend } from "./backends/ajax-embed";
import { BlueskyProbeBackend } from "./backends/bluesky";
import { BrowserProbeBackend } from "./backends/browser";
import { DailymotionProbeBackend } from "./backends/dailymotion";
import { FacebookProbeBackend } from "./backends/facebook";
import { GenericProbeBackend } from "./backends/generic";
import { LinkedinProbeBackend } from "./backends/linkedin";
import { InstagramProbeBackend } from "./backends/instagram";
import { RedditProbeBackend } from "./backends/reddit";
import { SoundcloudProbeBackend } from "./backends/soundcloud";
import { TumblrProbeBackend } from "./backends/tumblr";
import { TwitchProbeBackend } from "./backends/twitch";
import { KickProbeBackend } from "./backends/kick";
import { YtdlpProbeBackend } from "./backends/ytdlp";
import { XProbeBackend } from "./backends/x";
import { ExtractionPipeline } from "./pipeline";
import type { ExtractionBackend, ExtractionBackendModule } from "./types";
import type { YtdlpBin, YtdlpCookieProvider } from "../services/ytdlp";

const PROBE_ORDER = [
  "bluesky",
  "reddit",
  "dailymotion",
  "tumblr",
  "linkedin",
  "soundcloud",
  "kick",
  "twitch",
  "x",
  "instagram",
  "facebook",
  "ytdlp",
  "generic",
  "ajax",
  "browser",
] as const satisfies readonly ExtractionBackend[];

export interface ProbePipelineOptions {
  ytdlp: YtdlpBin;
  cookieProvider?: YtdlpCookieProvider;
}

export function createProbePipeline({
  ytdlp,
  cookieProvider,
}: ProbePipelineOptions): ExtractionPipeline {
  return new ExtractionPipeline(
    PROBE_ORDER.map((backend) => createBackend(backend, ytdlp, cookieProvider)),
  );
}

function createBackend(
  id: ExtractionBackend,
  ytdlp: YtdlpBin,
  cookieProvider?: YtdlpCookieProvider,
): ExtractionBackendModule {
  switch (id) {
    case "bluesky":
      return new BlueskyProbeBackend();
    case "reddit":
      return new RedditProbeBackend();
    case "dailymotion":
      return new DailymotionProbeBackend();
    case "tumblr":
      return new TumblrProbeBackend();
    case "linkedin":
      return new LinkedinProbeBackend(undefined, cookieProvider);
    case "soundcloud":
      return new SoundcloudProbeBackend();
    case "kick":
      return new KickProbeBackend();
    case "twitch":
      return new TwitchProbeBackend();
    case "x":
      return new XProbeBackend(undefined, cookieProvider);
    case "instagram":
      return new InstagramProbeBackend(undefined, cookieProvider);
    case "facebook":
      return new FacebookProbeBackend(undefined, cookieProvider);
    case "ytdlp":
      return new YtdlpProbeBackend(ytdlp);
    case "generic":
      return new GenericProbeBackend();
    case "ajax":
      return new AjaxEmbedProbeBackend();
    case "browser":
      return new BrowserProbeBackend();
  }
}
