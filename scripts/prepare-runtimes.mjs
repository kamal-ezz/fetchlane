import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const MAX_ARTIFACT_BYTES = 512 * 1024 * 1024;
const DOWNLOAD_HOSTS = new Set([
  "api.github.com",
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);
const manifest = JSON.parse(
  await readFile(path.join(root, "runtime-manifest.json"), "utf8"),
);
if (process.platform !== "linux" || process.arch !== "x64") {
  throw new Error("Bundled runtimes currently support Linux x64 only.");
}

const cacheDir = path.join(root, ".runtime-cache");
const bundleDir = path.join(root, "runtime-bundle", manifest.platform);
await mkdir(cacheDir, { recursive: true });
await rm(bundleDir, { recursive: true, force: true });
await mkdir(bundleDir, { recursive: true });

for (const [name, dependency] of Object.entries(manifest.dependencies)) {
  const extension =
    dependency.archive === "binary" ? "bin" : dependency.archive;
  const archivePath = path.join(
    cacheDir,
    `${name}-${dependency.version}.${extension}`,
  );
  if (!(await matchesHash(archivePath, dependency.sha256))) {
    assertDownloadUrl(dependency.url);
    const dependencyUrl = new URL(dependency.url);
    const response = await fetch(dependency.url, {
      redirect: "follow",
      headers:
        dependencyUrl.hostname === "api.github.com"
          ? { Accept: "application/octet-stream" }
          : undefined,
    });
    if (!response.ok)
      throw new Error(`Failed to download ${name}: HTTP ${response.status}`);
    assertDownloadUrl(response.url);
    const contentLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > MAX_ARTIFACT_BYTES) {
      throw new Error(`${name} exceeds the maximum artifact size.`);
    }
    const temporaryPath = `${archivePath}.partial`;
    const artifact = Buffer.from(await response.arrayBuffer());
    if (artifact.byteLength > MAX_ARTIFACT_BYTES) {
      throw new Error(`${name} exceeds the maximum artifact size.`);
    }
    await writeFile(temporaryPath, artifact);
    if (!(await matchesHash(temporaryPath, dependency.sha256))) {
      await rm(temporaryPath, { force: true });
      throw new Error(`${name} checksum verification failed.`);
    }
    await rename(temporaryPath, archivePath);
  }
  await install(name, dependency.archive, archivePath, bundleDir);
}

function assertDownloadUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || !DOWNLOAD_HOSTS.has(url.hostname)) {
    throw new Error(`Runtime artifact URL is not trusted: ${url.origin}`);
  }
}

await writeFile(
  path.join(bundleDir, "manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
);

async function matchesHash(file, expected) {
  try {
    const digest = createHash("sha256")
      .update(await readFile(file))
      .digest("hex");
    return digest === expected;
  } catch {
    return false;
  }
}

async function install(name, archive, archivePath, destination) {
  if (archive === "binary") {
    const target = path.join(destination, "yt-dlp");
    await writeFile(target, await readFile(archivePath));
    await chmod(target, 0o755);
    return;
  }
  const extractionDir = path.join(destination, name);
  await mkdir(extractionDir, { recursive: true });
  const command = archive === "zip" ? "unzip" : "tar";
  const args =
    archive === "zip"
      ? ["-q", archivePath, "-d", extractionDir]
      : ["-xJf", archivePath, "--strip-components=1", "-C", extractionDir];
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`Failed to extract ${name}.`);
}
