import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lookup } from "node:dns";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { Agent } from "undici";
import { videoPresetArgs, videoPresetSelector } from "../shared/video-preset";
import { MERGE_FAILURE_MESSAGE } from "../services/download-failure";
import { JobsDb } from "../services/db";
import { emptyProgress } from "../shared/job.types";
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
  createSafeDispatcher: async () => new Agent({ connect: { lookup } }),
}));

const [{ ExtractionPipeline }, { Manager }, { YtdlpBin }, toolsModule] =
  await Promise.all([
    import("../extract/pipeline"),
    import("../services/manager"),
    import("../services/ytdlp"),
    import("../services/tools"),
  ]);
// The same managed tools the app installs, kept between runs.
const tools = toolsModule.toolPaths(
  path.resolve("node_modules/.cache/fetchlane-tools"),
);
import type { ExtractionResult } from "../extract/types";
import type { Job, JobSpec } from "../shared/job.types";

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
  mediaRanges: string[];
  close(): Promise<void>;
}

let fixture: SmokeFixture;
let ytdlp: InstanceType<typeof YtdlpBin>;
let activeManager: InstanceType<typeof Manager> | null = null;

beforeAll(async () => {
  for (const id of ["ytDlp", "ffmpeg"] as const) {
    const file = id === "ytDlp" ? tools.ytDlp : tools.ffprobe;
    if (!(await stat(file).catch(() => null)))
      await toolsModule.installTool(id, tools);
  }
  fixture = await createSmokeFixture();
  ytdlp = new YtdlpBin(tools);
  await ytdlp.ensure();
}, 600_000);

afterAll(async () => {
  if (!fixture) return;
  await fixture.close();
  await rm(fixture.rootDir, { recursive: true, force: true });
});

afterEach(async () => {
  await activeManager?.cancelUnfinishedAndWait();
  activeManager = null;
});

describe("download workflow smoke test", () => {
  it("probes with yt-dlp, preserves queue order, resumes, and keeps duplicate outputs", async () => {
    const [pageProbe, unsupportedProbe] = await Promise.all([
      probe(`${fixture.baseUrl}/ytdlp.html`),
      probe(`${fixture.baseUrl}/empty.html`),
    ]);

    expect(pageProbe.capability.kind).toBe("supported");
    expect(pageProbe.probe?.kind).toBe("video");
    expect(pageProbe.probe?.formats.length).toBeGreaterThan(0);
    expect(unsupportedProbe.capability.kind).toBe("unsupported");
    expect(unsupportedProbe.probe).toBeNull();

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

    // The throttled job stays running long enough to reorder the queue behind
    // it and to pause and resume it mid-transfer.
    const throttled = manager.enqueue({
      ...baseSpec(`${fixture.baseUrl}/ytdlp.html`),
      title: "smoke-throttled",
      outputTemplate: "smoke-throttled.%(ext)s",
      networkOptions: { rateLimit: "2K" },
    });
    const second = manager.enqueue({
      ...baseSpec(`${fixture.baseUrl}/ytdlp.html`),
      outputTemplate: "smoke-second.%(ext)s",
    });
    const third = manager.enqueue({
      ...baseSpec(`${fixture.baseUrl}/ytdlp.html`),
      outputTemplate: "smoke-third.%(ext)s",
    });
    const fourth = manager.enqueue({
      ...baseSpec(`${fixture.baseUrl}/ytdlp.html`),
      outputTemplate: "smoke-fourth.%(ext)s",
      format: "bv*[ext=webm]+ba[ext=webm]/b[ext=webm]/best",
      extraArgs: ["--merge-output-format", "webm", "--recode-video", "webm"],
    });

    await waitForJob(manager, throttled, (job) =>
      Boolean(job.state === "running" && job.progress.downloadedBytes),
    );
    expect(manager.reorderQueue([fourth, third, second])).toEqual([
      fourth,
      third,
      second,
    ]);
    expect(manager.queuedIds()).toEqual([fourth, third, second]);

    manager.pause(throttled);
    await waitForJob(manager, throttled, (job) => job.state === "paused");
    manager.resume(throttled);

    const completed = await waitForJobs(manager, [
      throttled,
      fourth,
      third,
      second,
    ]);
    expect(completed.map((job) => job.state)).toEqual([
      "completed",
      "completed",
      "completed",
      "completed",
    ]);
    expect(runningOrder).toEqual([throttled, fourth, third, second, throttled]);
    expect(completionOrder).toEqual([fourth, third, second, throttled]);

    const outputPaths = completed.map((job) => requiredOutputPath(job));
    expect(path.extname(outputPaths[1]!)).toBe(".webm");
    expect(new Set(outputPaths).size).toBe(outputPaths.length);
    await Promise.all(
      outputPaths.map(async (outputPath) => {
        expect((await stat(outputPath)).size).toBeGreaterThan(0);
      }),
    );
  });

  it("preserves the earlier download when converting to another container", async () => {
    const manager = new Manager(ytdlp, 1, () => {});
    activeManager = manager;
    const spec = {
      ...baseSpec(`${fixture.baseUrl}/media.mp4`),
      outputTemplate: "same-media.%(ext)s",
    };
    const originalId = manager.enqueue(spec);
    const [original] = await waitForJobs(manager, [originalId]);
    const originalFile = requiredOutputPath(original!);
    const before = await readFile(originalFile);

    const convertedId = manager.enqueue({
      ...spec,
      format: videoPresetSelector("best", "webm"),
      extraArgs: [
        ...videoPresetArgs("webm"),
        "--no-mtime",
        "--write-info-json",
      ],
    });
    const [converted] = await waitForJobs(manager, [convertedId]);
    const convertedFile = requiredOutputPath(converted!);
    expect(convertedFile).toBe(path.join(fixture.outputDir, "same-media.webm"));
    expect(await readFile(originalFile)).toEqual(before);
    expect(
      (
        await stat(path.join(fixture.outputDir, "same-media.info.json"))
      ).isFile(),
    ).toBe(true);
    expect(
      (await readdir(fixture.outputDir)).some((name) =>
        name.startsWith(".fetchlane-"),
      ),
    ).toBe(false);

    const reusedId = manager.enqueue(spec);
    const [reused] = await waitForJobs(manager, [reusedId]);
    expect(requiredOutputPath(reused!)).toBe(originalFile);
  });

  it("retains converted media on collision and cleans up permanently removed jobs", async () => {
    const manager = new Manager(ytdlp, 1, () => {});
    activeManager = manager;
    const existing = path.join(fixture.outputDir, "collision.webm");
    await writeFile(existing, "existing file");
    const id = manager.enqueue({
      ...baseSpec(`${fixture.baseUrl}/media.mp4`),
      outputTemplate: "collision.%(ext)s",
      format: videoPresetSelector("best", "webm"),
      extraArgs: videoPresetArgs("webm"),
    });
    const failed = await waitForJob(
      manager,
      id,
      (job) => job.state === "failed",
    );
    const workspace = path.join(fixture.outputDir, `.fetchlane-${id}`);
    expect(failed.error).toContain("A different file already exists");
    expect(await readFile(existing, "utf8")).toBe("existing file");
    expect(
      (await stat(path.join(workspace, "collision.webm"))).size,
    ).toBeGreaterThan(0);
    await manager.remove(id);
    await expect(stat(workspace)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(existing, "utf8")).toBe("existing file");
  });

  it("keeps the destination intact when restarting an old failed merge", async () => {
    const existing = path.join(fixture.outputDir, "merge-retry.mp4");
    await writeFile(existing, "previous download");
    const db = new JobsDb(path.join(fixture.rootDir, "merge-profile"));
    const id = randomUUID();
    db.upsert({
      id,
      spec: {
        ...baseSpec(`${fixture.baseUrl}/media.mp4`),
        outputTemplate: "merge-retry.%(ext)s",
      },
      state: "failed",
      progress: emptyProgress(),
      outputFile: existing,
      error: MERGE_FAILURE_MESSAGE,
      logTail: [],
      queuePosition: null,
      createdAt: Date.now(),
      finishedAt: Date.now(),
    });
    const manager = new Manager(ytdlp, 1, () => {}, db);
    const workspace = path.join(fixture.outputDir, `.fetchlane-${id}`);
    try {
      manager.retry(id);
      const failed = await waitForJob(
        manager,
        id,
        (job) => job.state === "failed",
      );
      expect(failed.error).toContain("A different file already exists");
      expect(await readFile(existing, "utf8")).toBe("previous download");
      expect(await readFile(path.join(workspace, "merge-retry.mp4"))).toEqual(
        fixture.media,
      );
      await manager.remove(id);
      await expect(stat(workspace)).rejects.toMatchObject({ code: "ENOENT" });
      expect(await readFile(existing, "utf8")).toBe("previous download");
    } finally {
      await manager.cancelUnfinishedAndWait();
      db.close();
    }
  });

  it("resumes a persisted partial created before conversion workspaces existed", async () => {
    const output = path.join(fixture.outputDir, "legacy-resume.mp4");
    const partial = fixture.media.subarray(
      0,
      Math.floor(fixture.media.length / 2),
    );
    await writeFile(`${output}.part`, partial);
    const db = new JobsDb(path.join(fixture.rootDir, "legacy-profile"));
    const id = randomUUID();
    db.upsert({
      id,
      spec: {
        ...baseSpec(`${fixture.baseUrl}/media.mp4`),
        outputTemplate: "legacy-resume.%(ext)s",
        format: videoPresetSelector("best", "webm"),
        extraArgs: videoPresetArgs("webm"),
      },
      state: "paused",
      progress: { ...emptyProgress(), downloadedBytes: partial.length },
      outputFile: output,
      error: null,
      logTail: [],
      queuePosition: null,
      createdAt: Date.now(),
      finishedAt: null,
    });
    const manager = new Manager(ytdlp, 1, () => {}, db);
    const before = fixture.mediaRanges.length;
    try {
      manager.resume(id);
      const [job] = await waitForJobs(manager, [id]);
      expect(requiredOutputPath(job!)).toBe(
        path.join(fixture.outputDir, "legacy-resume.webm"),
      );
      expect(fixture.mediaRanges.slice(before)).toContain(
        `bytes=${partial.length}-`,
      );
    } finally {
      await manager.cancelUnfinishedAndWait();
      db.close();
    }
  });
});

describe("page scan smoke test", () => {
  it("refreshes an expired stream from its saved page before retrying", async () => {
    const manager = new Manager(
      ytdlp,
      1,
      () => {},
      null,
      null,
      new ExtractionPipeline(ytdlp, allowFixtureUrl),
    );
    activeManager = manager;
    manager.setReady(false);
    const id = manager.enqueue({
      ...baseSpec(`${fixture.baseUrl}/expired.m3u8`),
      outputTemplate: "refreshed.%(ext)s",
      sourcePage: `${fixture.baseUrl}/episode.html`,
      referer: `${fixture.baseUrl}/old-player.html`,
      networkOptions: { retries: 0 },
    });
    manager.cancel(id);
    manager.retry(id);
    manager.setReady(true);
    const [job] = await waitForJobs(manager, [id]);
    const output = requiredOutputPath(job!);
    expect(path.dirname(output)).toBe(fixture.outputDir);
    expect((await stat(output)).size).toBeGreaterThan(0);
  });

  it("finds a Referer-protected stream and downloads it with default concurrency", async () => {
    const pageUrl = `${fixture.baseUrl}/episode.html`;

    const result = await probe(pageUrl);

    expect(result.capability.kind).toBe("supported");
    expect(result.probe).toMatchObject({
      title: "Scan smoke episode",
      originalUrl: `${fixture.baseUrl}/hls/playlist.m3u8`,
      referer: `${fixture.baseUrl}/player.html`,
    });
    expect(result.probe?.formats.length).toBeGreaterThan(0);

    const manager = new Manager(ytdlp, 1, () => {});
    activeManager = manager;
    const title = "Scan smoke $PATH 100%";
    const id = manager.enqueue({
      ...baseSpec(result.probe?.originalUrl ?? ""),
      title,
      outputTemplate: "Scan smoke $PATH 100%% [%(id)s] (copy 2).%(ext)s",
      referer: result.probe?.referer ?? null,
    });

    const [job] = await waitForJobs(manager, [id]);
    const outputPath = requiredOutputPath(job as Job);
    expect(path.dirname(outputPath)).toBe(fixture.outputDir);
    expect(path.basename(outputPath)).toContain(title);
    expect(path.basename(outputPath)).toContain(" (copy 2).");
    expect((await stat(outputPath)).size).toBeGreaterThan(0);
  });
});

async function probe(url: string): Promise<ExtractionResult> {
  return new ExtractionPipeline(ytdlp, allowFixtureUrl).probe(url);
}

async function allowFixtureUrl(url: string): Promise<string> {
  if (!url.startsWith(`${fixture.baseUrl}/`)) {
    throw new Error(`Smoke test rejected non-fixture URL: ${url}`);
  }
  return url;
}

function baseSpec(url: string): JobSpec {
  return {
    url,
    format: null,
    outputTemplate: null,
    outputDir: fixture.outputDir,
    extraArgs: [],
    title: null,
    playlistItems: null,
  };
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

    const mediaRanges: string[] = [];
    const server = http.createServer((request, response) => {
      if (request.url === "/media.mp4" && request.headers.range)
        mediaRanges.push(request.headers.range);
      serveFixture(request, response, fixtureFiles);
    });
    await listen(server);
    const address = server.address() as AddressInfo;
    return {
      rootDir,
      outputDir,
      baseUrl: `http://127.0.0.1:${address.port}`,
      media,
      mediaRanges,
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
      tools.ffmpeg,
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
      tools.ffmpeg,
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
      `Smoke fixtures could not run FFmpeg: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function serveFixture(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  files: ReadonlyMap<string, Buffer>,
): void {
  const pathname = new URL(request.url ?? "/", "http://fixture.test").pathname;
  const origin = `http://${request.headers.host}`;
  const scanPages: Record<string, string> = {
    "/episode.html":
      '<!doctype html><title>Scan smoke episode</title><div class="player"><iframe src="/player.html" allowfullscreen></iframe></div>',
    // The stream URL only appears as escaped JSON inside a script, the way
    // many embedded players receive their configuration.
    "/player.html": `<!doctype html><div id="p"></div><script>window.__player = ${JSON.stringify(
      { sources: [{ file: `${origin}/hls/playlist.m3u8` }] },
    ).replace(/\//g, "\\/")};</script>`,
  };
  const scanPage = scanPages[pathname];
  if (scanPage) {
    sendBuffer(request, response, Buffer.from(scanPage), "text/html");
    return;
  }
  if (pathname.startsWith("/hls/")) {
    if (request.headers.referer !== `${origin}/player.html`) {
      response.writeHead(403).end();
      return;
    }
    sendFile(request, response, files, pathname.slice("/hls".length));
    return;
  }
  if (pathname === "/ytdlp.html" || pathname === "/empty.html") {
    const html = Buffer.from(
      pathname === "/ytdlp.html"
        ? '<!doctype html><title>yt-dlp smoke</title><video src="/media.mp4"></video>'
        : "<!doctype html><title>no media here</title><p>nothing to download</p>",
    );
    sendBuffer(request, response, html, "text/html; charset=utf-8");
    return;
  }
  sendFile(request, response, files, pathname);
}

function sendFile(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  files: ReadonlyMap<string, Buffer>,
  pathname: string,
): void {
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
  sendBuffer(request, response, body, contentType);
}

function sendBuffer(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  body: Buffer,
  contentType: string,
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
  response.end(selected);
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
