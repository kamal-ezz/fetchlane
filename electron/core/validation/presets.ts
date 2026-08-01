import { validateExtraArgs } from "./extra-args";
import {
  asLimitedOptionalString,
  asLimitedString,
  asRecord,
  rejectUnknownFields,
} from "./primitives";

const PRESET_KEYS = new Set([
  "id",
  "name",
  "format",
  "outputDir",
  "outputTemplate",
  "extraArgs",
  "subtitles",
  "sponsorblock",
  "postprocessing",
]);
const SUBTITLE_KEYS = new Set(["mode", "langs"]);
const SPONSORBLOCK_KEYS = new Set(["action", "categories"]);
const POSTPROCESSING_KEYS = new Set([
  "embedMetadata",
  "embedThumbnail",
  "embedChapters",
  "writeThumbnail",
  "writeInfoJson",
  "splitChapters",
  "recodeVideo",
]);
const SUBTITLE_MODES = new Set([
  "none",
  "embed",
  "write",
  "auto-embed",
  "auto-write",
]);
const SPONSORBLOCK_ACTIONS = new Set(["none", "mark", "remove"]);
const SPONSORBLOCK_CATEGORIES = new Set([
  "sponsor",
  "intro",
  "outro",
  "selfpromo",
  "preview",
  "filler",
  "interaction",
  "music_offtopic",
]);
const RECODE_FORMATS = new Set(["mp4", "mkv", "webm", "mov", "avi"]);

export function validatePresets(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("presets must be an array");
  if (value.length > 100) throw new Error("presets cannot contain more than 100 items");
  const ids = new Set<string>();
  return value.map((preset, index) => {
    const validated = validatePreset(preset, index);
    const id = validated.id as string;
    if (ids.has(id)) throw new Error(`presets contains duplicate id: ${id}`);
    ids.add(id);
    return validated;
  });
}

function validatePreset(value: unknown, index: number): Record<string, unknown> {
  const name = `presets[${index}]`;
  const preset = asRecord(value, name);
  rejectUnknownFields(preset, name, PRESET_KEYS);
  const subtitles = validateSubtitles(preset.subtitles, `${name}.subtitles`);
  const sponsorblock = validateSponsorBlock(
    preset.sponsorblock,
    `${name}.sponsorblock`,
  );
  const postprocessing = validatePostprocessing(
    preset.postprocessing,
    `${name}.postprocessing`,
  );
  return {
    id: asLimitedString(preset.id, `${name}.id`, 256),
    name: asLimitedString(preset.name, `${name}.name`, 256),
    format: asLimitedString(preset.format, `${name}.format`, 8 * 1024),
    outputDir: asLimitedOptionalString(
      preset.outputDir,
      `${name}.outputDir`,
      8 * 1024,
    ),
    outputTemplate: asLimitedOptionalString(
      preset.outputTemplate,
      `${name}.outputTemplate`,
      8 * 1024,
    ),
    extraArgs: validateExtraArgs(preset.extraArgs),
    subtitles,
    sponsorblock,
    postprocessing,
  };
}

function validateSubtitles(value: unknown, name: string) {
  const config = asRecord(value, name);
  rejectUnknownFields(config, name, SUBTITLE_KEYS);
  const mode = enumValue(config.mode, name + ".mode", SUBTITLE_MODES);
  return {
    mode,
    langs: asLimitedString(config.langs, `${name}.langs`, 2 * 1024),
  };
}

function validateSponsorBlock(value: unknown, name: string) {
  const config = asRecord(value, name);
  rejectUnknownFields(config, name, SPONSORBLOCK_KEYS);
  if (!Array.isArray(config.categories) || config.categories.length > 8) {
    throw new Error(`${name}.categories must be an array of supported categories`);
  }
  const categories = config.categories.map((category, index) =>
    enumValue(
      category,
      `${name}.categories[${index}]`,
      SPONSORBLOCK_CATEGORIES,
    ),
  );
  return {
    action: enumValue(config.action, `${name}.action`, SPONSORBLOCK_ACTIONS),
    categories: [...new Set(categories)],
  };
}

function validatePostprocessing(value: unknown, name: string) {
  const config = asRecord(value, name);
  rejectUnknownFields(config, name, POSTPROCESSING_KEYS);
  return {
    embedMetadata: booleanValue(config.embedMetadata, `${name}.embedMetadata`),
    embedThumbnail: booleanValue(config.embedThumbnail, `${name}.embedThumbnail`),
    embedChapters: booleanValue(config.embedChapters, `${name}.embedChapters`),
    writeThumbnail: booleanValue(config.writeThumbnail, `${name}.writeThumbnail`),
    writeInfoJson: booleanValue(config.writeInfoJson, `${name}.writeInfoJson`),
    splitChapters: booleanValue(config.splitChapters, `${name}.splitChapters`),
    recodeVideo:
      config.recodeVideo === null
        ? null
        : enumValue(config.recodeVideo, `${name}.recodeVideo`, RECODE_FORMATS),
  };
}

function enumValue(value: unknown, name: string, allowed: ReadonlySet<string>): string {
  if (typeof value !== "string" || !allowed.has(value)) {
    throw new Error(`${name} is not supported`);
  }
  return value;
}

function booleanValue(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${name} must be a boolean`);
  return value;
}
