import { validateExtraArgs } from "./extra-args";
import {
  asLimitedOptionalString,
  asLimitedString,
  asRecord,
  rejectUnknownFields,
} from "./primitives";
import {
  RECODE_FORMATS,
  SPONSORBLOCK_ACTIONS,
  SPONSORBLOCK_CATEGORIES,
  SUBTITLE_MODES,
  type PostprocessingConfig,
  type Preset,
  type RecodeFormat,
  type SponsorBlockAction,
  type SponsorBlockCategory,
  type SponsorBlockConfig,
  type SubtitleConfig,
  type SubtitleMode,
} from "../preset.types";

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

export function validatePresets(value: unknown): Preset[] {
  if (!Array.isArray(value)) throw new Error("presets must be an array");
  if (value.length > 100)
    throw new Error("presets cannot contain more than 100 items");
  const ids = new Set<string>();
  return value.map((preset, index) => {
    const validated = validatePreset(preset, index);
    if (ids.has(validated.id)) {
      throw new Error(`presets contains duplicate id: ${validated.id}`);
    }
    ids.add(validated.id);
    return validated;
  });
}

function validatePreset(value: unknown, index: number): Preset {
  const name = `presets[${index}]`;
  const preset = asRecord(value, name);
  rejectUnknownFields(preset, name, PRESET_KEYS);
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
    subtitles: validateSubtitles(preset.subtitles, `${name}.subtitles`),
    sponsorblock: validateSponsorBlock(
      preset.sponsorblock,
      `${name}.sponsorblock`,
    ),
    postprocessing: validatePostprocessing(
      preset.postprocessing,
      `${name}.postprocessing`,
    ),
  };
}

function validateSubtitles(value: unknown, name: string): SubtitleConfig {
  const config = asRecord(value, name);
  rejectUnknownFields(config, name, SUBTITLE_KEYS);
  return {
    mode: enumValue<SubtitleMode>(config.mode, `${name}.mode`, SUBTITLE_MODES),
    langs: asLimitedString(config.langs, `${name}.langs`, 2 * 1024),
  };
}

function validateSponsorBlock(
  value: unknown,
  name: string,
): SponsorBlockConfig {
  const config = asRecord(value, name);
  rejectUnknownFields(config, name, SPONSORBLOCK_KEYS);
  if (!Array.isArray(config.categories) || config.categories.length > 8) {
    throw new Error(
      `${name}.categories must be an array of supported categories`,
    );
  }
  const categories = config.categories.map((category, index) =>
    enumValue<SponsorBlockCategory>(
      category,
      `${name}.categories[${index}]`,
      SPONSORBLOCK_CATEGORIES,
    ),
  );
  return {
    action: enumValue<SponsorBlockAction>(
      config.action,
      `${name}.action`,
      SPONSORBLOCK_ACTIONS,
    ),
    categories: [...new Set(categories)],
  };
}

function validatePostprocessing(
  value: unknown,
  name: string,
): PostprocessingConfig {
  const config = asRecord(value, name);
  rejectUnknownFields(config, name, POSTPROCESSING_KEYS);
  return {
    embedMetadata: booleanValue(config.embedMetadata, `${name}.embedMetadata`),
    embedThumbnail: booleanValue(
      config.embedThumbnail,
      `${name}.embedThumbnail`,
    ),
    embedChapters: booleanValue(config.embedChapters, `${name}.embedChapters`),
    writeThumbnail: booleanValue(
      config.writeThumbnail,
      `${name}.writeThumbnail`,
    ),
    writeInfoJson: booleanValue(config.writeInfoJson, `${name}.writeInfoJson`),
    splitChapters: booleanValue(config.splitChapters, `${name}.splitChapters`),
    recodeVideo:
      config.recodeVideo === null
        ? null
        : enumValue<RecodeFormat>(
            config.recodeVideo,
            `${name}.recodeVideo`,
            RECODE_FORMATS,
          ),
  };
}

function enumValue<T extends string>(
  value: unknown,
  name: string,
  allowed: readonly T[],
): T {
  if (
    typeof value !== "string" ||
    !(allowed as readonly string[]).includes(value)
  ) {
    throw new Error(`${name} is not supported`);
  }
  return value as T;
}

function booleanValue(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${name} must be a boolean`);
  return value;
}
