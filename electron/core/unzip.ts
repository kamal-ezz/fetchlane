import { createReadStream, createWriteStream } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { pipeline } from "node:stream/promises";
import { createInflateRaw } from "node:zlib";

// A small zip reader for the archives Fetchlane installs tools from, so
// unpacking needs no system tools. It handles stored and deflated entries
// without zip64, encryption or symlinks, which covers every archive used.

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_EOCD_SEARCH = 22 + 0xffff;
const UNIX_HOST = 3;
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

interface Entry {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  localOffset: number;
  mode: number | null;
}

export interface UnzipOptions {
  // Extract only these members; everything when omitted.
  only?: readonly string[];
}

export async function unzip(
  archive: string,
  destination: string,
  { only }: UnzipOptions = {},
): Promise<void> {
  const root = path.resolve(destination);
  const file = await fs.open(archive, "r");
  try {
    const entries = await readCentralDirectory(file);
    const missing = only?.find(
      (member) => !entries.some((entry) => entry.name === member),
    );
    if (missing !== undefined)
      throw new Error(`The archive does not contain ${missing}.`);
    const wanted = only ? new Set(only) : null;
    const selected = wanted
      ? entries.filter((entry) => wanted.has(entry.name))
      : entries;
    const extraction = { file, archive, root };
    for (const entry of selected) await unpackEntry(extraction, entry);
  } finally {
    await file.close();
  }
}

async function unpackEntry(
  {
    file,
    archive,
    root,
  }: { file: fs.FileHandle; archive: string; root: string },
  entry: Entry,
): Promise<void> {
  const target = path.resolve(root, entry.name);
  if (!target.startsWith(root + path.sep))
    throw new Error(`Refusing to unpack ${entry.name} outside the folder.`);
  if (entry.name.endsWith("/")) {
    await fs.mkdir(target, { recursive: true });
    return;
  }
  if (entry.flags & 1) throw new Error(`${entry.name} is encrypted.`);
  if (entry.mode !== null && (entry.mode & S_IFMT) === S_IFLNK)
    throw new Error(`${entry.name} is a symbolic link.`);
  if (entry.method !== 0 && entry.method !== 8)
    throw new Error(`${entry.name} uses an unsupported compression.`);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const mode = entry.mode !== null ? (entry.mode & 0o777) | 0o600 : 0o644;
  if (entry.compressedSize === 0) {
    await fs.writeFile(target, "", { mode });
    return;
  }
  const start = await dataOffset(file, entry);
  const source = createReadStream(archive, {
    start,
    end: start + entry.compressedSize - 1,
  });
  const output = createWriteStream(target, { mode });
  if (entry.method !== 8) {
    await pipeline(source, output);
    return;
  }
  await pipeline(source, createInflateRaw(), output);
}

async function readCentralDirectory(file: fs.FileHandle): Promise<Entry[]> {
  const { size } = await file.stat();
  const tailLength = Math.min(size, MAX_EOCD_SEARCH);
  const tail = await read(file, size - tailLength, tailLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("The download is not a zip archive.");
  const count = tail.readUInt16LE(eocd + 10);
  const directorySize = tail.readUInt32LE(eocd + 12);
  const directoryOffset = tail.readUInt32LE(eocd + 16);
  if (count === 0xffff || directoryOffset === 0xffffffff)
    throw new Error("Large (zip64) archives are not supported.");
  const directory = await read(file, directoryOffset, directorySize);
  const entries: Entry[] = [];
  let offset = 0;
  for (let i = 0; i < count; i++) {
    if (directory.readUInt32LE(offset) !== CENTRAL_SIGNATURE)
      throw new Error("The zip archive is damaged.");
    const madeBy = directory.readUInt16LE(offset + 4);
    const nameLength = directory.readUInt16LE(offset + 28);
    const extraLength = directory.readUInt16LE(offset + 30);
    const commentLength = directory.readUInt16LE(offset + 32);
    const unixMode = directory.readUInt32LE(offset + 38) >>> 16;
    entries.push({
      flags: directory.readUInt16LE(offset + 8),
      method: directory.readUInt16LE(offset + 10),
      compressedSize: directory.readUInt32LE(offset + 20),
      localOffset: directory.readUInt32LE(offset + 42),
      name: directory.toString("utf8", offset + 46, offset + 46 + nameLength),
      mode: madeBy >> 8 === UNIX_HOST && unixMode ? unixMode : null,
    });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function dataOffset(file: fs.FileHandle, entry: Entry): Promise<number> {
  const header = await read(file, entry.localOffset, 30);
  if (header.readUInt32LE(0) !== LOCAL_SIGNATURE)
    throw new Error("The zip archive is damaged.");
  return (
    entry.localOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)
  );
}

async function read(
  file: fs.FileHandle,
  position: number,
  length: number,
): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, position);
  if (bytesRead !== length) throw new Error("The zip archive is truncated.");
  return buffer;
}
