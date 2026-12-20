import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { extraArgumentOptions } from "../core/validation/extra-args";
import { videoPresetArgs, videoPresetContainer } from "../shared/video-preset";
import type { Job, JobSpec } from "../shared/job.types";

interface Workspace {
  directory: string;
  destination: string;
}

export async function prepareConversion(
  spec: JobSpec,
  id: string,
  legacyOutput?: string | null,
  restart?: Job["restart"],
): Promise<{ spec: JobSpec; workspace?: Workspace }> {
  const options = extraArgumentOptions(spec.extraArgs);
  const extraArgs =
    conversionArgs(spec, options) ?? (restart ? spec.extraArgs : null);
  if (!extraArgs) return { spec };
  const template = spec.outputTemplate;
  const root = template ? path.parse(template).root : "";
  const relative = template?.slice(root.length) ?? null;
  const directory = workspaceDirectory(spec, id);

  // Preserve inputs when yt-dlp must evaluate a template or resume a partial
  // file in the destination itself. Otherwise all postprocessing is isolated.
  if (
    relative === "-" ||
    relative?.startsWith("~") ||
    expandsPath(relative ?? "") ||
    relative?.split(/[\\/]/).includes("..") ||
    expandsPath(spec.outputDir) ||
    (!(await statIfPresent(directory)) &&
      (await hasLegacyPartial(legacyOutput, options)))
  ) {
    if (restart)
      throw new Error(
        "Choose a file template inside the destination folder before restarting this download.",
      );
    return {
      spec: {
        ...spec,
        extraArgs: [
          ...extraArgs,
          "--keep-video",
          "--no-overwrites",
          "--no-post-overwrites",
        ],
      },
    };
  }

  try {
    await fs.mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if (errorCode(error) !== "EEXIST") throw error;
    if (!(await fs.lstat(directory)).isDirectory()) throw error;
  }
  return {
    spec: {
      ...spec,
      outputDir: directory,
      outputTemplate: relative,
      extraArgs,
    },
    workspace: { directory, destination: root || spec.outputDir },
  };
}

async function hasLegacyPartial(
  output: string | null | undefined,
  options: ReadonlySet<string>,
): Promise<boolean> {
  if (!output || !path.isAbsolute(output)) return false;
  if ((await statIfPresent(`${output}.part`))?.isFile()) return true;
  if ((await statIfPresent(`${output}.ytdl`))?.isFile()) return true;
  return options.has("--no-part") && !!(await statIfPresent(output))?.isFile();
}

export async function discardConversionWorkspace(
  spec: JobSpec,
  id: string,
  restart?: Job["restart"],
): Promise<void> {
  if (!restart && !conversionArgs(spec, extraArgumentOptions(spec.extraArgs)))
    return;
  const directory = workspaceDirectory(spec, id);
  if ((await statIfPresent(directory))?.isDirectory()) {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

function conversionArgs(
  spec: JobSpec,
  options: ReadonlySet<string>,
): string[] | null {
  const container = videoPresetContainer(spec);
  if (container) return videoPresetArgs(container);
  return ["--recode-video", "--remux-video", "--extract-audio", "-x"].some(
    (option) => options.has(option),
  )
    ? spec.extraArgs
    : null;
}

export async function publishConversion(
  workspace: Workspace,
  outputs: ReadonlySet<string>,
  complete: boolean,
): Promise<string> {
  const realWorkspace = await fs.realpath(workspace.directory);
  const files = new Map<string, string>();
  let lastOutput: string | undefined;
  for (const source of outputs) {
    const relative = path.relative(workspace.directory, source);
    if (
      !relative ||
      path.isAbsolute(relative) ||
      relative.split(path.sep)[0] === ".." ||
      !(await fs.lstat(source)).isFile() ||
      path.relative(realWorkspace, await fs.realpath(source)) !== relative
    )
      throw new Error("Invalid conversion output path.");
    const destination = path.join(workspace.destination, relative);
    files.set(source, destination);
    lastOutput = destination;
  }
  if (!lastOutput)
    throw new Error("The converter did not report an output file.");

  // yt-dlp reports final media paths. On success also deliver the sidecars
  // the user requested, such as subtitles, chapters, and retained sources.
  if (complete) await addSidecars(workspace, files);
  for (const [source, destination] of files) {
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await publishFile(source, destination, complete);
    // Once published, a finished pass no longer needs this writable path.
    if (complete) await fs.unlink(source);
  }
  if (complete)
    await fs.rm(workspace.directory, { recursive: true, force: true });
  return lastOutput;
}

// Adds every finished file in the workspace that is not already listed.
async function addSidecars(
  workspace: Workspace,
  files: Map<string, string>,
): Promise<void> {
  const entries = await fs.readdir(workspace.directory, {
    recursive: true,
    withFileTypes: true,
  });
  for (const entry of entries) {
    if (!entry.isFile() || /\.part(?:-Frag\d+)?$|\.ytdl$/.test(entry.name))
      continue;
    const source = path.join(entry.parentPath, entry.name);
    if (files.has(source)) continue;
    const relative = path.relative(workspace.directory, source);
    files.set(source, path.join(workspace.destination, relative));
  }
}

async function publishFile(
  source: string,
  destination: string,
  complete: boolean,
): Promise<void> {
  const copy = () =>
    fs.copyFile(
      source,
      destination,
      constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
    );
  try {
    if (!complete) {
      // A retry can still write to the workspace. Keep the delivered file independent.
      await copy();
      return;
    }
    await linkOrCopy(source, destination, copy);
  } catch (error) {
    if (errorCode(error) !== "EEXIST") throw error;
    if (await sameFile(source, destination)) return;
    throw new Error(
      `A different file already exists at ${destination}. Move it before retrying.`,
    );
  }
}

const LINK_UNSUPPORTED = ["EXDEV", "EPERM", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"];

// Hard-links the file, copying it where the file system cannot link.
async function linkOrCopy(
  source: string,
  destination: string,
  copy: () => Promise<void>,
): Promise<void> {
  try {
    await fs.link(source, destination);
  } catch (error) {
    if (!LINK_UNSUPPORTED.includes(errorCode(error) ?? "")) throw error;
    await copy();
  }
}

async function sameFile(source: string, destination: string): Promise<boolean> {
  const [staged, existing] = await Promise.all([
    fs.lstat(source),
    statIfPresent(destination),
  ]);
  if (!existing?.isFile() || staged.size !== existing.size) return false;
  if (staged.ino && staged.ino === existing.ino && staged.dev === existing.dev)
    return true;
  const [stagedHash, existingHash] = await Promise.all([
    hashFile(source),
    hashFile(destination),
  ]);
  return stagedHash === existingHash;
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

function workspaceDirectory(spec: JobSpec, id: string): string {
  if (!/^[a-z\d-]+$/i.test(id))
    throw new Error("Invalid conversion workspace id.");
  return path.join(spec.outputDir, `.fetchlane-${id}`);
}

async function statIfPresent(file: string) {
  return fs.lstat(file).catch((error: unknown) => {
    if (errorCode(error) !== "ENOENT") throw error;
    return null;
  });
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

function expandsPath(value: string): boolean {
  return (
    value.includes("$") ||
    (process.platform === "win32" && /%(?!\(|%)[\w(). -]+%/.test(value))
  );
}
