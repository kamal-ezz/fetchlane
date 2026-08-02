import { presetExtraArgs } from "@/lib/preset-args";
import type { Preset } from "@/lib/types";

export type PlaylistQuality =
  | "best"
  | "2160"
  | "1440"
  | "1080"
  | "720"
  | "480"
  | "360"
  | "audio";

export type PlaylistType = "mp4" | "webm" | "source" | "mp3" | "m4a";
export type PlaylistMode = "rule" | "preset" | "custom";

export interface PlaylistChoice {
  selected: boolean;
  mode: PlaylistMode;
  quality: PlaylistQuality;
  type: PlaylistType;
  presetId: string;
  customFormat: string;
  outputDir: string;
}

export interface ResolvedPlaylistRule {
  format: string;
  extraArgs: string[];
  outputTemplate: string | null;
  presetId: string | null;
}

const PLAYLIST_QUALITIES: Array<{
  value: PlaylistQuality;
  label: string;
}> = [
  { value: "best", label: "Best" },
  { value: "2160", label: "4K" },
  { value: "1440", label: "1440p" },
  { value: "1080", label: "1080p" },
  { value: "720", label: "720p" },
  { value: "480", label: "480p" },
  { value: "360", label: "360p" },
  { value: "audio", label: "Audio" },
];

export const VIDEO_PLAYLIST_QUALITIES = PLAYLIST_QUALITIES.filter(
  (option) => option.value !== "audio",
);
export const AUDIO_PLAYLIST_QUALITIES = PLAYLIST_QUALITIES.filter(
  (option) => option.value === "audio",
);

export const PLAYLIST_TYPES: Array<{
  value: PlaylistType;
  label: string;
}> = [
  { value: "mp4", label: "MP4" },
  { value: "webm", label: "WEBM" },
  { value: "source", label: "Source" },
  { value: "mp3", label: "MP3" },
  { value: "m4a", label: "M4A" },
];

export function createPlaylistChoice(): PlaylistChoice {
  return {
    selected: true,
    mode: "rule",
    quality: "1080",
    type: "mp4",
    presetId: "",
    customFormat: "",
    outputDir: "",
  };
}

export function createPlaylistChoices(
  count: number,
): Record<string, PlaylistChoice> {
  return Object.fromEntries(
    Array.from({ length: count }, (_, index) => [
      String(index),
      createPlaylistChoice(),
    ]),
  );
}

export function isAudioPlaylistType(type: PlaylistType): boolean {
  return type === "mp3" || type === "m4a";
}

export function qualityOptionsForType(type: PlaylistType) {
  return isAudioPlaylistType(type)
    ? AUDIO_PLAYLIST_QUALITIES
    : VIDEO_PLAYLIST_QUALITIES;
}

export function normalizePlaylistRule(choice: PlaylistChoice): PlaylistChoice {
  if (isAudioPlaylistType(choice.type)) return { ...choice, quality: "audio" };
  if (choice.quality === "audio") return { ...choice, quality: "1080" };
  return choice;
}

export function resolvePlaylistRule(
  choice: PlaylistChoice,
  presets: readonly Preset[],
): ResolvedPlaylistRule {
  if (choice.mode === "preset") {
    const preset =
      presets.find((candidate) => candidate.id === choice.presetId) ??
      presets[0];
    return {
      format: preset?.format ?? "best",
      extraArgs: preset ? presetExtraArgs(preset) : [],
      outputTemplate: preset?.outputTemplate ?? "%(title)s [%(id)s].%(ext)s",
      presetId: preset?.id ?? null,
    };
  }

  if (choice.mode === "custom" && choice.customFormat.trim()) {
    return baseRule(choice.customFormat.trim());
  }

  if (
    choice.quality === "audio" ||
    choice.type === "mp3" ||
    choice.type === "m4a"
  ) {
    return {
      ...baseRule("bestaudio/best"),
      extraArgs:
        choice.type === "mp3" || choice.type === "m4a"
          ? ["-x", "--audio-format", choice.type]
          : [],
    };
  }

  const height = choice.quality === "best" ? null : Number(choice.quality);
  const cap = height ? `[height<=${height}]` : "";
  const fallback = height ? `best${cap}/best` : "best";
  if (choice.type === "mp4") {
    return {
      ...baseRule(
        `bv*${cap}[ext=mp4]+ba[ext=m4a]/b${cap}[ext=mp4]/${fallback}`,
      ),
      extraArgs: ["--merge-output-format", "mp4"],
    };
  }
  if (choice.type === "webm") {
    return {
      ...baseRule(
        `bv*${cap}[ext=webm]+ba[ext=webm]/b${cap}[ext=webm]/${fallback}`,
      ),
      extraArgs: ["--merge-output-format", "webm"],
    };
  }
  return baseRule(
    height
      ? `bestvideo${cap}+bestaudio/best${cap}/best`
      : "bestvideo+bestaudio/best",
  );
}

export function playlistOutputTemplate({
  fallbackTemplate,
  requestedTemplate,
  folderName,
  useSubfolder,
  index,
  total,
}: {
  fallbackTemplate: string | null;
  requestedTemplate: string;
  folderName: string;
  useSubfolder: boolean;
  index: number;
  total: number;
}): string | null {
  const width = Math.max(2, String(total).length);
  const indexText = String(index + 1).padStart(width, "0");
  const template = requestedTemplate.trim() || fallbackTemplate;
  const fileTemplate = (template ?? "%(title)s [%(id)s].%(ext)s").replaceAll(
    "{index}",
    indexText,
  );
  if (!useSubfolder || /^(?:[a-zA-Z]:[\\/]|[\\/]{1,2})/.test(fileTemplate)) {
    return fileTemplate;
  }
  return `${sanitizePathSegment(folderName, "Playlist")}/${fileTemplate}`;
}

function baseRule(format: string): ResolvedPlaylistRule {
  return {
    format,
    extraArgs: [],
    outputTemplate: "%(title)s [%(id)s].%(ext)s",
    presetId: null,
  };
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
