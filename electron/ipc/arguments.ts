// Turns the raw arguments of each IPC call into the contract's argument
// types, or throws. The renderer is not trusted: every value is checked here
// before a handler sees it, and the map's type makes each validator produce
// exactly what the shared contract says its channel takes.
import { assertSafeProbeUrl } from "../core/url-security";
import {
  asBoolean,
  asId,
  asPath,
  asPositiveInt,
  asUrl,
  validateJobSpec,
  validateSettings,
} from "../core/validation/schemas";
import type { DialogOptions, InvokeArgs, InvokeChannel } from "../shared/ipc";
import { MAX_ENQUEUE_BATCH, type JobSpec } from "../shared/job.types";

export { MAX_ENQUEUE_BATCH };
const ENQUEUE_VALIDATION_CONCURRENCY = 8;
const MAX_HISTORY_QUERY = 2000;
const MAX_CLIPBOARD_TEXT = 256 * 1024;

type Parser<C extends InvokeChannel> = (
  raw: unknown[],
) => InvokeArgs<C> | Promise<InvokeArgs<C>>;

export type IpcArgumentParsers = { [C in InvokeChannel]: Parser<C> };

const none = (): [] => [];
const oneId = ([id]: unknown[]): [string] => [asId(id)];

export const ipcArguments: IpcArgumentParsers = {
  "cancel-probe": none,
  "probe-url": ([url]) => [asUrl(url)],
  "load-thumbnail": ([url]) => [asUrl(url)],
  "enqueue-many": async ([values, incognito = false]) => [
    await validatedJobSpecs(jobSpecBatch(values)),
    asBoolean(incognito, "incognito"),
  ],
  pause: oneId,
  "pause-all": none,
  "reorder-queue": ([ids]) => {
    if (!Array.isArray(ids)) throw new Error("Queue order must be an array");
    return [ids.map((id) => asId(id))];
  },
  "clear-terminal-history": none,
  retry: oneId,
  resume: oneId,
  cancel: oneId,
  remove: oneId,
  "list-jobs": none,
  "history-page": ([query, offset, limit]) => {
    if (typeof query !== "string" || query.length > MAX_HISTORY_QUERY)
      throw new Error("Invalid history search");
    if (
      typeof offset !== "number" ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    )
      throw new Error("Invalid history offset");
    return [query, offset, asPositiveInt(limit, "page size", 100)];
  },
  "completed-duplicate-counts": ([specs]) => [
    jobSpecBatch(specs).map(validateJobSpec),
  ],
  "storage-check": ([directory, requiredBytes]) => [
    asPath(directory, "outputDir"),
    optionalRequiredBytes(requiredBytes),
  ],
  "clipboard-read-url": none,
  "clipboard-write-text": ([value]) => {
    if (typeof value !== "string" || value.length > MAX_CLIPBOARD_TEXT)
      throw new Error("Clipboard text must be a string no larger than 256 KiB");
    return [value];
  },
  "get-downloads-dir": none,
  "show-open-dialog": ([options]) => [sanitizeOpenDialogOptions(options)],
  "open-folder": ([path]) => [asPath(path, "path")],
  "open-job-output": oneId,
  "open-job-log": oneId,
  "show-in-folder": ([path]) => [asPath(path, "path")],
  "settings-load": none,
  "runtime-info": none,
  "dependency-update-check": none,
  "dependency-update": none,
  "repair-tools": none,
  "open-data-folder": none,
  "restart-app": none,
  "settings-save": ([settings]) => [validateSettings(settings)],
  "preferences-save": ([settings]) => [validateSettings(settings)],
  "window-minimize": none,
  "window-toggle-maximize": none,
  "window-close": none,
  "window-quit-guard-ready": none,
  "window-quit-guard-result": ([id, allow]) => [
    asPositiveInt(id, "quit request id", Number.MAX_SAFE_INTEGER),
    asBoolean(allow, "allow quit"),
  ],
  "window-is-maximized": none,
  "window-platform": none,
};

function jobSpecBatch(values: unknown): unknown[] {
  if (!Array.isArray(values) || values.length > MAX_ENQUEUE_BATCH)
    throw new Error(`A batch can contain up to ${MAX_ENQUEUE_BATCH} jobs`);
  return values;
}

async function validatedJobSpec(value: unknown): Promise<JobSpec> {
  const spec = validateJobSpec(value);
  const url = await assertSafeProbeUrl(spec.url);
  return { ...spec, url };
}

async function validatedJobSpecs(values: unknown[]): Promise<JobSpec[]> {
  const resolved = new Array<JobSpec>(values.length);
  let nextIndex = 0;
  // Each worker takes the next unclaimed index until none are left.
  const worker = async () => {
    for (let index = nextIndex++; index < values.length; index = nextIndex++)
      resolved[index] = await validatedJobSpec(values[index]);
  };
  await Promise.all(
    Array.from(
      { length: Math.min(ENQUEUE_VALIDATION_CONCURRENCY, values.length) },
      worker,
    ),
  );
  return resolved;
}

function optionalRequiredBytes(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value;
  }
  throw new Error("requiredBytes must be a non-negative number");
}

export function sanitizeOpenDialogOptions(value: unknown): DialogOptions {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Dialog options must be an object");
  }
  const options = value as Record<string, unknown>;
  const allowed = new Set([
    "title",
    "defaultPath",
    "buttonLabel",
    "properties",
  ]);
  for (const key of Object.keys(options)) {
    if (!allowed.has(key))
      throw new Error(`Dialog option is not supported: ${key}`);
  }
  const properties = options.properties;
  const supportedProperties = new Set(["openDirectory", "createDirectory"]);
  if (
    properties !== undefined &&
    (!Array.isArray(properties) ||
      properties.some((property) => !supportedProperties.has(property)))
  ) {
    throw new Error("Only directory selection is supported");
  }
  const dialogProperties: DialogOptions["properties"] = properties?.includes(
    "createDirectory",
  )
    ? ["openDirectory", "createDirectory"]
    : ["openDirectory"];
  return {
    title:
      typeof options.title === "string"
        ? options.title.slice(0, 256)
        : undefined,
    defaultPath:
      typeof options.defaultPath === "string"
        ? asPath(options.defaultPath, "defaultPath")
        : undefined,
    buttonLabel:
      typeof options.buttonLabel === "string"
        ? options.buttonLabel.slice(0, 64)
        : undefined,
    properties: dialogProperties,
  };
}
