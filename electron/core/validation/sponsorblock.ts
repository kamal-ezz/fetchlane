import {
  SPONSORBLOCK_ACTIONS,
  SPONSORBLOCK_CATEGORIES,
  type SponsorBlockAction,
  type SponsorBlockCategory,
  type SponsorBlockConfig,
} from "../preferences.types";
import { asRecord, rejectUnknownFields } from "./primitives";

const SPONSORBLOCK_KEYS = new Set(["action", "categories"]);

export function validateSponsorBlock(
  value: unknown,
  name: string,
): SponsorBlockConfig {
  const config = asRecord(value, name);
  rejectUnknownFields(config, name, SPONSORBLOCK_KEYS);
  if (
    !SPONSORBLOCK_ACTIONS.includes(config.action as SponsorBlockAction) ||
    !Array.isArray(config.categories) ||
    config.categories.length > SPONSORBLOCK_CATEGORIES.length
  ) {
    throw new Error(`${name} is not supported`);
  }
  const categories = config.categories.map((category) => {
    if (!SPONSORBLOCK_CATEGORIES.includes(category as SponsorBlockCategory)) {
      throw new Error(`${name}.categories contains an unsupported category`);
    }
    return category as SponsorBlockCategory;
  });
  return {
    action: config.action as SponsorBlockAction,
    categories: [...new Set(categories)],
  };
}
