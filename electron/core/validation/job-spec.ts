import type { JobSpec } from "../../services/manager.types";
import { validateExtraArgs } from "./extra-args";
import { validatePartialNetworkOptions } from "./network";
import { validateSponsorBlock } from "./sponsorblock";
import {
  asHttpUrl,
  asLimitedOptionalString,
  asPath,
  asPositiveInt,
  asRecord,
  asUrl,
  rejectUnknownFields,
} from "./primitives";

const MAX_COLLECTION_TOTAL = 100_000;
const JOB_SPEC_KEYS = new Set([
  "url",
  "format",
  "outputTemplate",
  "outputDir",
  "presetId",
  "extraArgs",
  "title",
  "playlistItems",
  "referer",
  "networkOptions",
  "collection",
  "sponsorblock",
]);
const COLLECTION_KEYS = new Set(["sourceUrl", "title", "index", "total"]);

export function validateJobSpec(value: unknown): JobSpec {
  const raw = asRecord(value, "Job spec");
  rejectUnknownFields(raw, "jobSpec", JOB_SPEC_KEYS);
  const spec: JobSpec = {
    url: asUrl(raw.url),
    format: asLimitedOptionalString(raw.format, "format", 8 * 1024),
    outputTemplate: asLimitedOptionalString(
      raw.outputTemplate,
      "outputTemplate",
      8 * 1024,
    ),
    outputDir: asPath(raw.outputDir, "outputDir"),
    presetId: asLimitedOptionalString(raw.presetId, "presetId", 256),
    extraArgs: validateExtraArgs(raw.extraArgs ?? []),
    title: asLimitedOptionalString(raw.title, "title", 4 * 1024),
    playlistItems: asPlaylistItems(raw.playlistItems),
  };
  if (raw.referer !== undefined && raw.referer !== null) {
    spec.referer = asHttpUrl(raw.referer, "referer");
  }
  if (raw.networkOptions !== undefined) {
    spec.networkOptions = validatePartialNetworkOptions(raw.networkOptions);
  }
  if (raw.collection !== undefined) {
    spec.collection = validateCollection(raw.collection);
  }
  if (raw.sponsorblock !== undefined && raw.sponsorblock !== null) {
    spec.sponsorblock = validateSponsorBlock(
      raw.sponsorblock,
      "jobSpec.sponsorblock",
    );
  }
  return spec;
}

export function asPlaylistItems(value: unknown): string | null {
  const range = asLimitedOptionalString(value, "playlistItems", 16 * 1024);
  if (range === null) return null;
  const trimmed = range.trim();
  if (!trimmed) return null;
  if (!/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(trimmed)) {
    throw new Error("playlistItems must look like 1-5,7,10-15");
  }
  return trimmed;
}

function validateCollection(value: unknown): JobSpec["collection"] {
  if (value === null) return null;
  const raw = asRecord(value, "collection");
  rejectUnknownFields(raw, "collection", COLLECTION_KEYS);
  const total = asPositiveInt(
    raw.total,
    "collection.total",
    MAX_COLLECTION_TOTAL,
  );
  return {
    sourceUrl: asHttpUrl(raw.sourceUrl, "collection.sourceUrl"),
    title: asLimitedOptionalString(raw.title, "collection.title", 4 * 1024),
    index: asPositiveInt(raw.index, "collection.index", total),
    total,
  };
}
