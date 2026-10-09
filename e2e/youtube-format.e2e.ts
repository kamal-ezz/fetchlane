import { execFileSync, spawnSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import {
  clickDownload,
  jobLog,
  launchFetchlane,
  probe,
  probeInApp,
  ProbeFailure,
  waitForFinishedJob,
  type Fetchlane,
} from "./app";

// "Me at the zoo" (19s). Like longer videos, it offers each quality both as a
// direct file and as an HLS stream (for example 134 and 230 at 240p).
// Fetchlane used to recommend the HLS twin because it advertises a higher
// bitrate; some of those streams carry frames without timestamps, and the
// download then failed at the final FFmpeg merge.
const SHORT_VIDEO = "https://www.youtube.com/watch?v=jNQXAC9IVRw";

// YouTube asks shared cloud IPs (CI runners) to sign in before it serves
// anything. Fetchlane only reports that as "needs an authenticated session",
// so when it does, plain yt-dlp is asked directly: if YouTube bot-walls it
// too, the problem is the network, not Fetchlane, and the test is skipped
// with YouTube's message. Any other failure still fails.
const YOUTUBE_BOT_WALL = /confirm you(?:'|’)?re not a bot|sign in to confirm/i;

let fetchlane: Fetchlane;

test.beforeEach(async () => {
  fetchlane = await launchFetchlane();
});

test.afterEach(async () => {
  await fetchlane?.close();
});

test("downloads a YouTube video through a direct format and merges it", async () => {
  const { page } = fetchlane;

  try {
    await probe(page, SHORT_VIDEO);
  } catch (error) {
    const wall = error instanceof ProbeFailure ? youtubeBotWall() : null;
    test.skip(wall !== null, `YouTube blocked this network: ${wall}`);
    throw error;
  }
  await clickDownload(page);
  const job = await waitForFinishedJob(page);
  expect(job.state, jobLog(fetchlane, job)).toBe("completed");

  const probed = await probeInApp(page, SHORT_VIDEO);
  const protocolById = new Map(
    probed.formats.map((format) => [format.formatId, format.protocol]),
  );
  const chosenIds = (job.spec.format ?? "")
    .split("/")[0]
    .split("+")
    .filter((id) => protocolById.has(id));
  expect(chosenIds.length, `format ${job.spec.format}`).toBeGreaterThan(0);
  for (const id of chosenIds) {
    expect(protocolById.get(id), `protocol of format ${id}`).toBe("https");
  }

  const log = jobLog(fetchlane, job);
  expect(log).not.toContain("No supported JavaScript runtime");
  expect(log).toContain("--js-runtimes deno:");

  // MP4 with AAC is the default: it plays everywhere, unlike Opus in MKV.
  expect(job.outputFile).toMatch(/\.mp4$/);
  const streams = ffprobeStreams(job.outputFile!);
  expect(
    streams.map((stream) => `${stream.codec_type}:${stream.codec_name}`).sort(),
  ).toEqual(["audio:aac", "video:h264"]);
  expect(ffprobeDuration(job.outputFile!)).toBeGreaterThan(18);
});

function youtubeBotWall(): string | null {
  const result = spawnSync(
    "yt-dlp",
    ["--ignore-config", "--impersonate", "chrome", "-J", SHORT_VIDEO],
    { encoding: "utf8", timeout: 60_000 },
  );
  const error = result.stderr
    .split("\n")
    .find((line) => YOUTUBE_BOT_WALL.test(line));
  return result.status !== 0 && error ? error.trim() : null;
}

interface Stream {
  codec_type: string;
  codec_name: string;
}

function ffprobeStreams(file: string): Stream[] {
  const output = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_type,codec_name",
      "-of",
      "json",
      file,
    ],
    { encoding: "utf8" },
  );
  return (JSON.parse(output) as { streams: Stream[] }).streams;
}

function ffprobeDuration(file: string): number {
  const output = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
    { encoding: "utf8" },
  );
  return Number.parseFloat(output);
}
