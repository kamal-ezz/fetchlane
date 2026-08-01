import { api } from "@/lib/api";
import type { Preset } from "@/lib/types";
import { createStore } from "@/stores/store";

const LEGACY_STORAGE_KEY = "fetchlane-presets";
const NO_SUBTITLES = { mode: "none" as const, langs: "en" };
const NO_SPONSORBLOCK = { action: "none" as const, categories: [] };
const NO_POSTPROCESSING = {
  embedMetadata: false,
  embedThumbnail: false,
  embedChapters: false,
  writeThumbnail: false,
  writeInfoJson: false,
  splitChapters: false,
  recodeVideo: null,
};

const DEFAULT_PRESETS: Preset[] = [
  createVideoPreset("best-1080p", "Best ≤1080p mp4", "1080"),
  createVideoPreset("best-720p", "Best ≤720p mp4", "720"),
  createVideoPreset("best-480p", "Best ≤480p mp4", "480"),
  createVideoPreset("best-360p", "Best ≤360p mp4", "360"),
  {
    id: "audio-mp3",
    name: "Audio (mp3)",
    format: "bestaudio/best",
    outputDir: null,
    outputTemplate: "%(title)s.%(ext)s",
    extraArgs: ["-x", "--audio-format", "mp3", "--audio-quality", "0"],
    subtitles: { ...NO_SUBTITLES },
    sponsorblock: { ...NO_SPONSORBLOCK, categories: [] },
    postprocessing: { ...NO_POSTPROCESSING },
  },
  {
    id: "best",
    name: "Best available",
    format: "bv*+ba/b",
    outputDir: null,
    outputTemplate: "%(title)s [%(id)s].%(ext)s",
    extraArgs: [],
    subtitles: { ...NO_SUBTITLES },
    sponsorblock: { ...NO_SPONSORBLOCK, categories: [] },
    postprocessing: { ...NO_POSTPROCESSING },
  },
];

function createVideoPreset(id: string, name: string, height: string): Preset {
  return {
    id,
    name,
    format: `bv*[height<=${height}]+ba/b[height<=${height}]`,
    outputDir: null,
    outputTemplate: "%(title)s [%(id)s].%(ext)s",
    extraArgs: ["--merge-output-format", "mp4"],
    subtitles: { ...NO_SUBTITLES },
    sponsorblock: { ...NO_SPONSORBLOCK, categories: [] },
    postprocessing: { ...NO_POSTPROCESSING },
  };
}

function normalizePreset(preset: Partial<Preset> & { id: string; name: string }): Preset {
  return {
    id: preset.id,
    name: preset.name,
    format: preset.format ?? "bv*+ba/b",
    outputDir: preset.outputDir ?? null,
    outputTemplate: preset.outputTemplate ?? null,
    extraArgs: Array.isArray(preset.extraArgs) ? preset.extraArgs : [],
    subtitles: preset.subtitles
      ? {
          mode: preset.subtitles.mode ?? "none",
          langs: preset.subtitles.langs ?? "en",
        }
      : { ...NO_SUBTITLES },
    sponsorblock: preset.sponsorblock
      ? {
          action: preset.sponsorblock.action ?? "none",
          categories: Array.isArray(preset.sponsorblock.categories)
            ? preset.sponsorblock.categories
            : [],
        }
      : { ...NO_SPONSORBLOCK, categories: [] },
    postprocessing: preset.postprocessing
      ? { ...NO_POSTPROCESSING, ...preset.postprocessing }
      : { ...NO_POSTPROCESSING },
  };
}

function mergeDefaults(stored: Preset[]): Preset[] {
  const existing = new Set(stored.map((preset) => preset.id));
  return [
    ...stored,
    ...DEFAULT_PRESETS.filter((preset) => !existing.has(preset.id)),
  ];
}

export const presets = createStore<Preset[]>(DEFAULT_PRESETS);

export async function initPresets(): Promise<void> {
  let stored = await api.presetsLoad<Preset[]>();
  if (!stored) {
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      try {
        stored = JSON.parse(legacy) as Preset[];
        await api.presetsSave(stored);
      } catch {
      }
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    }
  }
  if (!stored?.length) return;

  const merged = mergeDefaults(stored.map(normalizePreset));
  presets.set(merged);
  if (merged.length !== stored.length) await api.presetsSave(merged);
}

export async function savePresets(next: Preset[]): Promise<void> {
  presets.set(next);
  await api.presetsSave(next);
}

export function replacePresets(next: Preset[]): void {
  presets.set(next);
}
