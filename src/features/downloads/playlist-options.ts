import { absolutePathPattern } from "@/lib/validation";
import { videoPresetArgs, videoPresetSelector } from "@shared/video-preset";
import {
  DEFAULT_DOWNLOAD_QUALITY,
  type DownloadQualityOptions,
} from "@/lib/types";

export { DEFAULT_DOWNLOAD_QUALITY, type DownloadQualityOptions };

type DownloadQuality = DownloadQualityOptions["quality"];
type DownloadType = DownloadQualityOptions["type"];
export type PlaylistMode = "rule" | "custom";

export interface PlaylistChoice extends DownloadQualityOptions {
  selected: boolean;
  mode: PlaylistMode;
  customFormat: string;
  outputDir: string;
}

interface ResolvedQuality {
  format: string;
  extraArgs: string[];
}

const VIDEO_QUALITIES: Array<{ value: DownloadQuality; label: string }> = [
  { value: "best", label: "Best" },
  { value: "2160", label: "4K" },
  { value: "1440", label: "1440p" },
  { value: "1080", label: "1080p" },
  { value: "720", label: "720p" },
  { value: "480", label: "480p" },
  { value: "360", label: "360p" },
];
const AUDIO_QUALITIES: typeof VIDEO_QUALITIES = [
  { value: "audio", label: "Audio" },
];

export const DOWNLOAD_TYPES: Array<{
  value: DownloadType;
  label: string;
}> = [
  { value: "mp4", label: "MP4" },
  { value: "webm", label: "WEBM" },
  { value: "source", label: "Source" },
  { value: "mp3", label: "MP3" },
  { value: "m4a", label: "M4A" },
];

export const DEFAULT_OUTPUT_TEMPLATE = "%(title)s [%(id)s].%(ext)s";

export function createPlaylistChoice(
  quality: DownloadQualityOptions = DEFAULT_DOWNLOAD_QUALITY,
): PlaylistChoice {
  return {
    selected: true,
    mode: "rule",
    ...quality,
    customFormat: "",
    outputDir: "",
  };
}

export function isAudioDownloadType(type: DownloadType): boolean {
  return type === "mp3" || type === "m4a";
}

export function qualityOptionsForType(type: DownloadType) {
  return isAudioDownloadType(type) ? AUDIO_QUALITIES : VIDEO_QUALITIES;
}

export function normalizeDownloadQuality(
  choice: DownloadQualityOptions,
): DownloadQualityOptions {
  if (isAudioDownloadType(choice.type)) return { ...choice, quality: "audio" };
  if (choice.quality === "audio")
    return { ...choice, quality: DEFAULT_DOWNLOAD_QUALITY.quality };
  return choice;
}

export function resolvePlaylistRule(choice: PlaylistChoice): ResolvedQuality {
  const customFormat = choice.customFormat.trim();
  return choice.mode === "custom" && customFormat
    ? { format: customFormat, extraArgs: [] }
    : resolveDownloadQuality(choice);
}

export function resolveDownloadQuality(
  choice: DownloadQualityOptions,
): ResolvedQuality {
  const { type, quality } = choice;
  if (type === "mp3" || type === "m4a") {
    return {
      format: "bestaudio/best",
      extraArgs: ["-x", "--audio-format", type],
    };
  }

  const cap =
    quality === "best" || quality === "audio" ? "" : `[height<=${quality}]`;
  const fallback = cap ? `best${cap}/best` : "best";
  if (type === "source") {
    return { format: `bestvideo${cap}+bestaudio/${fallback}`, extraArgs: [] };
  }

  return {
    format: videoPresetSelector(quality, type),
    // A combined fallback may need conversion even when no merge is needed.
    extraArgs: videoPresetArgs(type),
  };
}

export function playlistOutputTemplate({
  requestedTemplate,
  folderName,
  useSubfolder,
  index,
  total,
}: {
  requestedTemplate: string;
  folderName: string;
  useSubfolder: boolean;
  index: number;
  total: number;
}): string {
  const width = Math.max(2, String(total).length);
  const indexText = String(index + 1).padStart(width, "0");
  const fileTemplate = (
    requestedTemplate.trim() || DEFAULT_OUTPUT_TEMPLATE
  ).replaceAll("{index}", indexText);
  if (!useSubfolder || absolutePathPattern.test(fileTemplate)) {
    return fileTemplate;
  }
  return `${sanitizePathSegment(folderName, "Playlist")}/${fileTemplate}`;
}

function sanitizePathSegment(value: string, fallback: string): string {
  return (
    value
      .replace(/[\\/:*?"<>|]+/g, "-")
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .replace(/\.+$/g, "")
      .trim()
      .slice(0, 120) || fallback
  );
}
