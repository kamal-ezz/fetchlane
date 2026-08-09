import { execFile } from "node:child_process";
import { lookup } from "node:dns";
import { mkdtemp, mkdir, readFile, readdir, rm, stat } from "node:fs/promises";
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

vi.mock("../services/request-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/request-context")>()),
  sealRequestContext: () => undefined,
  openRequestContext: () => null,
}));

const [{ ExtractionPipeline }, { GenericProbeBackend }, { YtdlpProbeBackend }] =
  await Promise.all([
    import("../extract/pipeline"),
    import("../extract/backends/generic"),
    import("../extract/backends/ytdlp"),
  ]);
const [{ Manager }, { YtdlpBin }] = await Promise.all([
  import("../services/manager"),
  import("../services/ytdlp"),
]);
import type { ExtractionResult } from "../extract/types";
import type { Job, JobSpec } from "../services/manager.types";

const execFileAsync = promisify(execFile);
const FIXTURE_ETAG = '"fetchlane-smoke-v1"';
const FIXTURE_LAST_MODIFIED = "Sat, 01 Aug 2026 00:00:00 GMT";
const POLL_INTERVAL_MS = 20;
const WORKFLOW_TIMEOUT_MS = 45_000;

interface SmokeFixture {
  rootDir: string;
  outputDir: string;
  baseUrl: string;
  media: Buffer;
  close(): Promise<void>;
}

let fixture: SmokeFixture;
let ytdlp: InstanceType<typeof YtdlpBin>;
let activeManager: InstanceType<typeof Manager> | null = null;

beforeAll(async () => {
  fixture = await createSmokeFixture();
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

describe("download workflow smoke test", () => {
  it("probes every engine, preserves queue order, resumes, and keeps duplicate outputs", async () => {
    const [ytdlpProbe, directProbe, hlsProbe] = await Promise.all([
      probeWithYtdlp(`${fixture.baseUrl}/ytdlp.html`),
      probeWithGeneric(`${fixture.baseUrl}/media.mp4`),
      probeWithGeneric(`${fixture.baseUrl}/playlist.m3u8`),
    ]);

    expect(ytdlpProbe.backend).toBe("ytdlp");
    expect(ytdlpProbe.probe?.kind).toBe("video");
    expect(ytdlpProbe.sources).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "direct" })]),
    );
    expect(directProbe).toMatchObject({
      backend: "generic",
      sources: [{ kind: "direct" }],
    });
    expect(hlsProbe).toMatchObject({
      backend: "generic",
      sources: [{ kind: "hls" }],
    });

    const runningOrder: string[] = [];
    const completionOrder: string[] = [];
    const manager = new Manager(ytdlp, 1, (channel, data) => {
      if (channel !== "job://state") return;
      const event = data as { id: string; state: Job["state"] };
      if (event.state === "running") runningOrder.push(event.id);
      if (event.state === "completed") completionOrder.push(event.id);
    });
    activeManager = manager;
    manager.setNetworkOptions({
      rateLimit: "",
      retries: 0,
      concurrentFragments: 1,
      proxy: "",
    });

    const firstDirect = manager.enqueue(
      directSpec(directProbe, {
        title: "smoke-direct",
        networkOptions: { rateLimit: "1K" },
      }),
    );
    const ytdlpJob = manager.enqueue({
      ...baseSpec(`${fixture.baseUrl}/ytdlp.html`),
      outputTemplate: "smoke-ytdlp.%(ext)s",
    });
    const hlsJob = manager.enqueue({
      ...baseSpec(firstSource(hlsProbe, "hls")),
      title: "smoke-hls",
      downloadEngine: "hls",
    });
    const secondDirect = manager.enqueue(
      directSpec(directProbe, { title: "smoke-direct" }),
    );

    await waitForJob(manager, firstDirect, (job) =>
      Boolean(job.state === "running" && job.progress.downloadedBytes),
    );
    expect(manager.reorderQueue([secondDirect, hlsJob, ytdlpJob])).toEqual([
      secondDirect,
      hlsJob,
      ytdlpJob,
    ]);
    expect(manager.queuedIds()).toEqual([secondDirect, hlsJob, ytdlpJob]);

    manager.pause(firstDirect);
    await waitForJob(manager, firstDirect, (job) => job.state === "paused");
    manager.resume(firstDirect);

    const completed = await waitForJobs(manager, [
      firstDirect,
      secondDirect,
      hlsJob,
      ytdlpJob,
    ]);
    expect(completed.map((job) => job.state)).toEqual([
      "completed",
      "completed",
      "completed",
      "completed",
    ]);
    expect(runningOrder).toEqual([
      firstDirect,
      secondDirect,
      hlsJob,
      ytdlpJob,
      firstDirect,
    ]);
    expect(completionOrder).toEqual([
      secondDirect,
      hlsJob,
      ytdlpJob,
      firstDirect,
    ]);
    expect(completed[0].spec.downloadEngine).toBe("direct");
    expect(completed[1].spec.downloadEngine).toBe("direct");
    expect(completed[2].spec.downloadEngine).toBe("hls");
    expect(completed[3].spec.downloadEngine).toBeUndefined();

    const outputPaths = completed.map((job) => requiredOutputPath(job));
    expect(new Set(outputPaths).size).toBe(outputPaths.length);
    await Promise.all(
      outputPaths.map(async (outputPath) => {
        expect((await stat(outputPath)).size).toBeGreaterThan(0);
      }),
    );
    await expect(readFile(requiredOutputPath(completed[0]))).resolves.toEqual(
      fixture.media,
    );
    await expect(readFile(requiredOutputPath(completed[1]))).resolves.toEqual(
      fixture.media,
    );
  });
});

async function probeWithYtdlp(url: string): Promise<ExtractionResult> {
  return new ExtractionPipeline(
    [new YtdlpProbeBackend(ytdlp)],
    allowFixtureUrl,
  ).probe(url);
}

async function probeWithGeneric(url: string): Promise<ExtractionResult> {
  return new ExtractionPipeline(
    [new GenericProbeBackend()],
    allowFixtureUrl,
  ).probe(url);
}

async function allowFixtureUrl(url: string): Promise<string> {
  if (!url.startsWith(`${fixture.baseUrl}/`)) {
    throw new Error(`Smoke test rejected non-fixture URL: ${url}`);
  }
  return url;
}

function directSpec(
  probe: ExtractionResult,
  overrides: Partial<JobSpec>,
): JobSpec {
  return {
    ...baseSpec(firstSource(probe, "direct")),
    downloadEngine: "direct",
    ...overrides,
  };
}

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

function firstSource(result: ExtractionResult, kind: "direct" | "hls"): string {
  const source = result.sources.find((candidate) => candidate.kind === kind);
  if (!source) throw new Error(`${result.backend} did not return ${kind}`);
  return source.url;
}

async function waitForJob(
  manager: InstanceType<typeof Manager>,
  id: string,
  predicate: (job: Job) => boolean,
): Promise<Job> {
  const deadline = Date.now() + WORKFLOW_TIMEOUT_MS;
  for (;;) {
    const job = manager.listJobs().find((candidate) => candidate.id === id);
    if (!job) throw new Error(`Smoke job disappeared: ${id}`);
    if (predicate(job)) return job;
    if (job.state === "failed" || job.state === "cancelled") {
      throw new Error(
        `Smoke job ${id} entered ${job.state}: ${job.error ?? job.logTail.join("\n")}`,
      );
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `Timed out waiting for smoke job ${id}; state=${job.state}\n${job.logTail.join("\n")}`,
      );
    }
    await delay(POLL_INTERVAL_MS);
  }
}

async function waitForJobs(
  manager: InstanceType<typeof Manager>,
  ids: string[],
): Promise<Job[]> {
  await Promise.all(
    ids.map((id) =>
      waitForJob(manager, id, (job) => job.state === "completed"),
    ),
  );
  return ids.map((id) => {
    const job = manager.listJobs().find((candidate) => candidate.id === id);
    if (!job) throw new Error(`Completed smoke job disappeared: ${id}`);
    return job;
  });
}

function requiredOutputPath(job: Job): string {
  if (!job.outputFile) throw new Error(`Job ${job.id} has no output file`);
  return job.outputFile;
}

async function createSmokeFixture(): Promise<SmokeFixture> {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "fetchlane-smoke-"));
  try {
    const fixtureDir = path.join(rootDir, "fixtures");
    const outputDir = path.join(rootDir, "downloads");
    await Promise.all([
      mkdir(fixtureDir, { recursive: true }),
      mkdir(outputDir, { recursive: true }),
    ]);
    await generateMediaFixtures(fixtureDir);
    const fixtureFiles = new Map<string, Buffer>();
    for (const name of await readdir(fixtureDir)) {
      fixtureFiles.set(`/${name}`, await readFile(path.join(fixtureDir, name)));
    }
    const media = fixtureFiles.get("/media.mp4");
    if (!media) throw new Error("FFmpeg did not create the smoke media file");

    const server = http.createServer((request, response) => {
      serveFixture(request, response, fixtureFiles);
    });
    await listen(server);
    const address = server.address() as AddressInfo;
    return {
      rootDir,
      outputDir,
      baseUrl: `http://127.0.0.1:${address.port}`,
      media,
      close: () => closeServer(server),
    };
  } catch (error) {
    await rm(rootDir, { recursive: true, force: true });
    throw error;
  }
}

async function generateMediaFixtures(directory: string): Promise<void> {
  const playlistPath = path.join(directory, "playlist.m3u8");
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
        "color=c=black:s=64x64:r=10:d=4",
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
        playlistPath,
      ],
      { timeout: 30_000 },
    );
    await execFileAsync(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        playlistPath,
        "-c",
        "copy",
        path.join(directory, "media.mp4"),
      ],
      { timeout: 30_000 },
    );
  } catch (error) {
    throw new Error(
      `Smoke fixtures require FFmpeg on PATH: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function serveFixture(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  files: ReadonlyMap<string, Buffer>,
): void {
  const pathname = new URL(request.url ?? "/", "http://fixture.test").pathname;
  if (pathname === "/ytdlp.html") {
    const html = Buffer.from(
      '<!doctype html><title>yt-dlp smoke</title><video src="/media.mp4"></video>',
    );
    sendBuffer(request, response, html, "text/html; charset=utf-8", false);
    return;
  }
  const body = files.get(pathname);
  if (!body) {
    response.writeHead(404).end();
    return;
  }
  const contentType = pathname.endsWith(".m3u8")
    ? "application/vnd.apple.mpegurl"
    : pathname.endsWith(".ts")
      ? "video/mp2t"
      : "video/mp4";
  sendBuffer(request, response, body, contentType, pathname === "/media.mp4");
}

function sendBuffer(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  body: Buffer,
  contentType: string,
  throttle: boolean,
): void {
  const range = parseRange(request.headers.range, body.byteLength);
  const selected = range ? body.subarray(range.start, range.end + 1) : body;
  response.writeHead(range ? 206 : 200, {
    "accept-ranges": "bytes",
    "content-length": selected.byteLength,
    "content-type": contentType,
    etag: FIXTURE_ETAG,
    "last-modified": FIXTURE_LAST_MODIFIED,
    ...(range
      ? {
          "content-range": `bytes ${range.start}-${range.end}/${body.byteLength}`,
        }
      : {}),
  });
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  if (!throttle || selected.byteLength === 1) {
    response.end(selected);
    return;
  }
  writeSlowly(response, selected);
}

function parseRange(
  value: string | undefined,
  size: number,
): { start: number; end: number } | null {
  const match = /^bytes=(\d+)-(\d*)$/.exec(value ?? "");
  if (!match) return null;
  const start = Number(match[1]);
  const requestedEnd = match[2] ? Number(match[2]) : size - 1;
  return { start, end: Math.min(requestedEnd, size - 1) };
}

function writeSlowly(response: http.ServerResponse, body: Buffer): void {
  let offset = 0;
  const write = () => {
    if (response.destroyed) return;
    if (offset >= body.byteLength) {
      response.end();
      return;
    }
    const nextOffset = Math.min(offset + 128, body.byteLength);
    response.write(body.subarray(offset, nextOffset));
    offset = nextOffset;
    setTimeout(write, 15);
  };
  write();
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
  return new Promise((resolve) => setTimeout(resolve, ms));
}
