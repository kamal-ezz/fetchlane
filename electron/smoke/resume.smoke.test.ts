import { execFile } from "node:child_process";
import { lookup } from "node:dns";
import { mkdtemp, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { Agent } from "undici";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("../core/url-security", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../core/url-security")>()),
  assertSafeProbeUrl: async (url: string) => url,
}));

vi.mock("../services/safe-network", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/safe-network")>()),
  createSafeLookup: () => lookup,
  createSafeDispatcher: () => new Agent({ connect: { lookup } }),
}));

const [{ Manager }, { YtdlpBin }] = await Promise.all([
  import("../services/manager"),
  import("../services/ytdlp"),
]);
import type { Job, JobSpec } from "../services/manager.types";

const execFileAsync = promisify(execFile);
const POLL_INTERVAL_MS = 20;
const RESUME_TIMEOUT_MS = 40_000;
// The download is broken from this segment onward on the first pass, so the
// segments below it are the ones a working resume must not fetch twice.
const BREAK_AT_SEGMENT = 3;

// A direct download only needs bytes, not decodable media, so the file it
// resumes is synthetic and does not depend on FFmpeg.
const DIRECT_FILE_BYTES = 2 * 1024 * 1024;
const DIRECT_CUTOFF_BYTES = 700 * 1024;

interface ResumeFixture {
  rootDir: string;
  outputDir: string;
  baseUrl: string;
  segmentCount: number;
  directBytes: number;
  requestCounts: Map<string, number>;
  playlistTokens: Set<string>;
  rangeStarts: number[];
  setHealthy(healthy: boolean): void;
  close(): Promise<void>;
}

let fixture: ResumeFixture;
let ytdlp: InstanceType<typeof YtdlpBin>;
let activeManager: InstanceType<typeof Manager> | null = null;

beforeAll(async () => {
  fixture = await createResumeFixture();
  ytdlp = new YtdlpBin();
});

afterAll(async () => {
  ytdlp?.dispose();
  if (!fixture) return;
  await fixture.close();
  await rm(fixture.rootDir, { recursive: true, force: true });
});

afterEach(async () => {
  await activeManager?.cancelUnfinishedAndWait();
  activeManager = null;
});

describe("resume smoke test", () => {
  it("resumes a failed HLS download instead of refetching completed segments", async () => {
    const manager = new Manager(ytdlp, 1, () => {});
    activeManager = manager;
    manager.setNetworkOptions({
      rateLimit: "",
      retries: 0,
      concurrentFragments: 1,
      proxy: "",
    });

    fixture.setHealthy(false);
    const id = manager.enqueue({
      ...baseSpec(`${fixture.baseUrl}/playlist.m3u8`),
      title: "smoke-hls-resume",
      downloadEngine: "hls",
    });
    const failed = await waitForState(manager, id, "failed");
    expect(failed.error).toBeTruthy();

    const fetchedBeforeRetry = segmentRequestCounts();
    expect(fetchedBeforeRetry.slice(0, BREAK_AT_SEGMENT)).toEqual(
      Array.from({ length: BREAK_AT_SEGMENT }, () => 1),
    );

    fixture.setHealthy(true);
    manager.retry(id);
    const completed = await waitForState(manager, id, "completed");

    // The whole point: the segments already on disk are never requested again.
    expect(segmentRequestCounts().slice(0, BREAK_AT_SEGMENT)).toEqual(
      fetchedBeforeRetry.slice(0, BREAK_AT_SEGMENT),
    );
    // And the playlist really did restamp its token between the two attempts,
    // so the checkpoint survived a body that changed byte-for-byte.
    expect(fixture.playlistTokens.size).toBeGreaterThan(1);

    expect(completed.outputFile).toBeTruthy();
    expect((await stat(completed.outputFile as string)).size).toBeGreaterThan(
      0,
    );
  });

  it("resumes a failed direct download from the bytes already on disk", async () => {
    const manager = new Manager(ytdlp, 1, () => {});
    activeManager = manager;
    manager.setNetworkOptions({
      rateLimit: "",
      retries: 0,
      concurrentFragments: 1,
      proxy: "",
    });

    fixture.setHealthy(false);
    const id = manager.enqueue({
      ...baseSpec(`${fixture.baseUrl}/file.bin`),
      title: "smoke-direct-resume",
      downloadEngine: "direct",
    });
    await waitForState(manager, id, "failed");

    // Resume is only meaningful if the failed attempt left bytes behind.
    const partial = await partialFileBytes(fixture.outputDir);
    expect(partial).toBeGreaterThan(0);

    fixture.rangeStarts.length = 0;
    fixture.setHealthy(true);
    manager.retry(id);
    const completed = await waitForState(manager, id, "completed");

    // Resuming means asking for the remainder, not the whole file again.
    const resumedFrom = fixture.rangeStarts.filter((start) => start > 0);
    expect(resumedFrom.length).toBeGreaterThan(0);
    expect(Math.max(...resumedFrom)).toBeGreaterThanOrEqual(
      DIRECT_CUTOFF_BYTES,
    );

    const output = await readFile(completed.outputFile as string);
    expect(output.byteLength).toBe(fixture.directBytes);
    expect(output.every((byte, index) => byte === index % 251)).toBe(true);
  });
});

function baseSpec(url: string): JobSpec {
  return {
    url,
    format: null,
    outputTemplate: null,
    outputDir: fixture.outputDir,
    presetId: null,
    extraArgs: [],
    title: null,
    playlistItems: null,
  };
}

function segmentRequestCounts(): number[] {
  return Array.from({ length: fixture.segmentCount }, (_, index) => {
    return fixture.requestCounts.get(segmentName(index)) ?? 0;
  });
}

function segmentName(index: number): string {
  return `/segment-${String(index).padStart(3, "0")}.ts`;
}

async function partialFileBytes(outputDir: string): Promise<number> {
  let bytes = 0;
  for (const name of await readdir(outputDir)) {
    if (!name.endsWith(".part")) continue;
    bytes += (await stat(path.join(outputDir, name))).size;
  }
  return bytes;
}

async function waitForState(
  manager: InstanceType<typeof Manager>,
  id: string,
  state: Job["state"],
): Promise<Job> {
  const deadline = Date.now() + RESUME_TIMEOUT_MS;
  for (;;) {
    const job = manager.listJobs().find((candidate) => candidate.id === id);
    if (!job) throw new Error(`Smoke job disappeared: ${id}`);
    if (job.state === state) return job;
    if (Date.now() >= deadline) {
      throw new Error(
        `Timed out waiting for ${state}; state=${job.state} error=${job.error}\n${job.logTail.join("\n")}`,
      );
    }
    await delay(POLL_INTERVAL_MS);
  }
}

async function createResumeFixture(): Promise<ResumeFixture> {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "fetchlane-resume-"));
  try {
    const fixtureDir = path.join(rootDir, "fixtures");
    const outputDir = path.join(rootDir, "downloads");
    await Promise.all([
      mkdir(fixtureDir, { recursive: true }),
      mkdir(outputDir, { recursive: true }),
    ]);
    await generateHlsFixtures(fixtureDir);

    const files = new Map<string, Buffer>();
    for (const name of await readdir(fixtureDir)) {
      files.set(`/${name}`, await readFile(path.join(fixtureDir, name)));
    }
    const playlist = files.get("/playlist.m3u8");
    if (!playlist) throw new Error("FFmpeg did not create the smoke playlist");
    const segmentCount = [...files.keys()].filter((name) =>
      name.endsWith(".ts"),
    ).length;
    if (segmentCount <= BREAK_AT_SEGMENT) {
      throw new Error(
        `Smoke fixture needs more than ${BREAK_AT_SEGMENT} segments`,
      );
    }

    const requestCounts = new Map<string, number>();
    const playlistTokens = new Set<string>();
    const rangeStarts: number[] = [];
    const directFile = Buffer.alloc(DIRECT_FILE_BYTES);
    for (let offset = 0; offset < directFile.byteLength; offset++) {
      directFile[offset] = offset % 251;
    }
    let healthy = true;
    let nextToken = 0;

    const server = http.createServer((request, response) => {
      const pathname = new URL(request.url ?? "/", "http://fixture.test")
        .pathname;
      requestCounts.set(pathname, (requestCounts.get(pathname) ?? 0) + 1);

      if (pathname === "/playlist.m3u8") {
        // Restamp a session token on every fetch, exactly like the CDN that
        // made whole-text fingerprints discard a valid checkpoint.
        const token = `token${String(nextToken++).padStart(8, "0")}`;
        playlistTokens.add(token);
        const body = playlist
          .toString("utf8")
          .replace("#EXTM3U", `#EXTM3U\n#EXT-X-TOKEN=${token}`);
        response
          .writeHead(200, {
            "content-type": "application/vnd.apple.mpegurl",
            "content-length": Buffer.byteLength(body),
          })
          .end(body);
        return;
      }

      if (pathname === "/file.bin") {
        serveDirectFile(
          request,
          response,
          directFile,
          () => healthy,
          (start) => rangeStarts.push(start),
        );
        return;
      }

      const index = segmentIndex(pathname);
      if (!healthy && index !== null && index >= BREAK_AT_SEGMENT) {
        response.writeHead(500).end();
        return;
      }
      const body = files.get(pathname);
      if (!body) {
        response.writeHead(404).end();
        return;
      }
      response
        .writeHead(200, {
          "content-type": "video/mp2t",
          "content-length": body.byteLength,
        })
        .end(body);
    });
    await listen(server);
    const address = server.address() as AddressInfo;

    return {
      rootDir,
      outputDir,
      baseUrl: `http://127.0.0.1:${address.port}`,
      segmentCount,
      directBytes: DIRECT_FILE_BYTES,
      requestCounts,
      playlistTokens,
      rangeStarts,
      setHealthy: (value) => {
        healthy = value;
      },
      close: () => closeServer(server),
    };
  } catch (error) {
    await rm(rootDir, { recursive: true, force: true });
    throw error;
  }
}

function serveDirectFile(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  file: Buffer,
  isHealthy: () => boolean,
  recordRangeStart: (start: number) => void,
): void {
  const match = /^bytes=(\d+)-/.exec(request.headers.range ?? "");
  const start = match ? Number(match[1]) : 0;
  if (match) recordRangeStart(start);
  const body = file.subarray(start);

  response.writeHead(match ? 206 : 200, {
    "accept-ranges": "bytes",
    "content-type": "application/octet-stream",
    "content-length": body.byteLength,
    etag: '"fetchlane-resume-v1"',
    ...(match
      ? {
          "content-range": `bytes ${start}-${file.byteLength - 1}/${file.byteLength}`,
        }
      : {}),
  });
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  if (isHealthy()) {
    response.end(body);
    return;
  }
  // Cut the connection mid-transfer so the job fails with real bytes on disk.
  // The destroy has to wait for the flush, or the client receives nothing.
  response.write(body.subarray(0, DIRECT_CUTOFF_BYTES), () => {
    setTimeout(() => response.destroy(), 50);
  });
}

function segmentIndex(pathname: string): number | null {
  const match = /^\/segment-(\d+)\.ts$/.exec(pathname);
  return match ? Number(match[1]) : null;
}

async function generateHlsFixtures(directory: string): Promise<void> {
  try {
    await execFileAsync(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x64:r=10:d=8",
        "-c:v",
        "mpeg2video",
        "-f",
        "hls",
        "-hls_time",
        "1",
        "-hls_list_size",
        "0",
        "-hls_segment_filename",
        path.join(directory, "segment-%03d.ts"),
        path.join(directory, "playlist.m3u8"),
      ],
      { timeout: 30_000 },
    );
  } catch (error) {
    throw new Error(
      `Smoke fixtures require FFmpeg on PATH: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function listen(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
