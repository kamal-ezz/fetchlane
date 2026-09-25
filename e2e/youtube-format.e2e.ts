import { execFileSync } from "node:child_process";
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
// anything. That says nothing about Fetchlane, so the test is skipped, with
// YouTube's message, instead of failing; any other probe failure still fails.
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
    if (error instanceof ProbeFailure && YOUTUBE_BOT_WALL.test(error.details)) {
      test.skip(true, `YouTube blocked this network: ${error.details}`);
    }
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

  const streams = ffprobeStreams(job.outputFile!);
  expect(streams.map((stream) => stream.codec_type).sort()).toEqual([
    "audio",
    "video",
  ]);
  expect(ffprobeDuration(job.outputFile!)).toBeGreaterThan(18);
});

function ffprobeStreams(file: string): Array<{ codec_type: string }> {
  const output = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "stream=codec_type", "-of", "json", file],
    { encoding: "utf8" },
  );
  return (JSON.parse(output) as { streams: Array<{ codec_type: string }> })
    .streams;
}

function ffprobeDuration(file: string): number {
  const output = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
    { encoding: "utf8" },
  );
  return Number.parseFloat(output);
}
