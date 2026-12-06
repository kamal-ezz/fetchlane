import { net, protocol } from "electron";
import { promises as fs } from "fs";
import * as path from "path";
import { pathToFileURL } from "url";
import { isPathInside, resolveAppProtocolPath } from "../core/security";

function notFound(): Response {
  return new Response("Not found", {
    status: 404,
    headers: {
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'",
      "content-type": "text/plain; charset=utf-8",
      "x-content-type-options": "nosniff",
    },
  });
}

export function registerAppSchemeAsPrivileged(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: "app",
      privileges: { secure: true, standard: true, supportFetchAPI: true },
    },
  ]);
}

export function registerAppProtocol(buildDir: string): void {
  const resolvedBuildDir = path.resolve(buildDir);
  const realBuildDir = fs.realpath(resolvedBuildDir).catch(() => null);

  protocol.handle("app", async (request) => {
    const assetPath = resolveAppProtocolPath(request.url, resolvedBuildDir);
    if (!assetPath) return notFound();
    return serveAsset(assetPath, realBuildDir);
  });
}

// Serves a file only if it really lies inside the build folder.
async function serveAsset(
  assetPath: string,
  realBuildDir: Promise<string | null>,
): Promise<Response> {
  try {
    const [root, realAssetPath] = await Promise.all([
      realBuildDir,
      fs.realpath(assetPath),
    ]);
    if (!root || !isPathInside(root, realAssetPath)) return notFound();

    const asset = await fs.stat(realAssetPath);
    if (!asset.isFile()) return notFound();

    const response = await net.fetch(pathToFileURL(realAssetPath).toString());
    return response.ok ? response : notFound();
  } catch {
    return notFound();
  }
}
