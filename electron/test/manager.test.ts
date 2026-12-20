import { describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { Manager, resolveNetworkOptions } from "../services/manager";
import { buildDownloadArgs } from "../services/ytdlp-args";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobLogFiles } from "../services/job-log";
import { JobsDb } from "../services/db";
import {
  alternateDuplicateDownloadKey,
  duplicateDownloadKey,
} from "../shared/duplicate-download";
import { videoPresetArgs, videoPresetSelector } from "../shared/video-preset";
import type { Job } from "../shared/job.types";
import {
  accumulateProgress,
  newStreamTracker,
  parseOutputPath,
  parseProgressLine,
} from "../services/download-progress";
import {
  automaticRetryAttempts,
  classifyDownloadFailure,
  retryDelayMs,
  retryableFailureReason,
} from "../services/download-failure";
import type { YtdlpBin } from "../services/ytdlp";

const baseSpec = {
  url: "https://example.com/video",
  format: null,
  outputTemplate: null,
  outputDir: "/tmp",
  extraArgs: [],
  title: null,
  playlistItems: null,
};

function testYtdlp(): YtdlpBin {
  return {
    proxyUrl: (override: string) => override,
    runtimeArgs: () => [],
    ensure: async () => ({ path: "yt-dlp", version: "test" }),
  } as unknown as YtdlpBin;
}

function fakeDb(overrides: Partial<JobsDb> = {}): JobsDb {
  return {
    get: () => undefined,
    loadActive: () => [],
    upsert: () => {},
    upsertMany: () => {},
    delete: () => {},
    terminalJobs: () => [],
    setQueueOrder: () => {},
    kvGet: () => null,
    kvSet: () => {},
    close: () => {},
    ...overrides,
  } as JobsDb;
}

function cloneJob(job: Job): Job {
  return {
    ...job,
    spec: { ...job.spec, extraArgs: [...job.spec.extraArgs] },
    progress: { ...job.progress },
    logTail: [...job.logTail],
  };
}

function jobFixture(patch: Partial<Job> = {}): Job {
  return {
    id: "job-1",
    spec: { ...baseSpec },
    state: "queued",
    progress: {
      downloadedBytes: null,
      totalBytes: null,
      totalBytesEstimate: null,
      speedBps: null,
      etaSeconds: null,
      percent: null,
    },
    error: null,
    logTail: [],
    outputFile: null,
    queuePosition: null,
    createdAt: 1,
    finishedAt: null,
    ...patch,
  };
}

describe("parseProgressLine", () => {
  it("parses yt-dlp progress template output", () => {
    expect(parseProgressLine("PROGRESS|50|200|220|10|15")).toEqual({
      downloadedBytes: 50,
      totalBytes: 200,
      totalBytesEstimate: 220,
      speedBps: 10,
      etaSeconds: 15,
      percent: 25,
    });
  });

  it("uses estimated totals when exact totals are unavailable", () => {
    expect(parseProgressLine("PROGRESS|50|NA|200|None|")).toEqual({
      downloadedBytes: 50,
      totalBytes: null,
      totalBytesEstimate: 200,
      speedBps: null,
      etaSeconds: null,
      percent: 25,
    });
  });

  it("handles missing totals as indeterminate progress", () => {
    expect(parseProgressLine("PROGRESS|50|NA|NA|None|")).toEqual({
      downloadedBytes: 50,
      totalBytes: null,
      totalBytesEstimate: null,
      speedBps: null,
      etaSeconds: null,
      percent: null,
    });
  });

  it("ignores normal log lines", () => {
    expect(parseProgressLine("[download] Destination: file.mp4")).toBeNull();
  });
});

describe("parseOutputPath", () => {
  it("captures download destinations", () => {
    expect(parseOutputPath("[download] Destination: /tmp/video.mp4")).toBe(
      "/tmp/video.mp4",
    );
  });

  it("captures merger output paths", () => {
    expect(
      parseOutputPath('[Merger] Merging formats into "/tmp/final file.mp4"'),
    ).toBe("/tmp/final file.mp4");
  });

  it("captures extracted audio destinations", () => {
    expect(parseOutputPath("[ExtractAudio] Destination: /tmp/audio.mp3")).toBe(
      "/tmp/audio.mp3",
    );
  });

  it("captures the final file after converting the video container", () => {
    expect(
      parseOutputPath(
        "[VideoConvertor] Converting video from webm to mp4; Destination: /tmp/final file.mp4",
      ),
    ).toBe("/tmp/final file.mp4");
  });

  it("captures files reported by yt-dlp's final path and existing-file messages", () => {
    expect(parseOutputPath('FETCHLANE_OUTPUT|"/tmp/final file.mp4"')).toBe(
      "/tmp/final file.mp4",
    );
    expect(
      parseOutputPath(
        "[download] /tmp/final file.mp4 has already been downloaded",
      ),
    ).toBe("/tmp/final file.mp4");
  });
});

it("matches old and new duplicate indexes for the same container preset", () => {
  const directory = mkdtempSync(join(tmpdir(), "fetchlane-duplicate-presets-"));
  const db = new JobsDb(directory);
  const spec = {
    ...baseSpec,
    format: videoPresetSelector("1080", "mp4"),
    extraArgs: videoPresetArgs("mp4"),
  };
  try {
    const manager = new Manager(testYtdlp(), 1, () => {}, db);
    manager.setReady(false);
    for (const args of [["--merge-output-format", "mp4"], spec.extraArgs]) {
      const id = manager.enqueue({ ...spec, extraArgs: args });
      db.upsert({
        ...manager.listJobs().find((job) => job.id === id)!,
        state: "completed",
      });
    }
    const rawDb = new Database(join(directory, "jobs.db"));
    try {
      const id = manager.listJobs()[1]!.id;
      rawDb
        .prepare("UPDATE jobs SET duplicate_key = ? WHERE id = ?")
        .run(alternateDuplicateDownloadKey(spec), id);
    } finally {
      rawDb.close();
    }
    expect(duplicateDownloadKey(spec)).toBe(
      duplicateDownloadKey({
        ...spec,
        extraArgs: ["--merge-output-format", "mp4"],
      }),
    );
    expect(db.completedDuplicateCount(spec)).toBe(2);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("accumulateProgress", () => {
  const line = (
    downloadedBytes: number | null,
    totalBytes: number | null,
    speedBps: number | null = null,
    etaSeconds: number | null = null,
  ) => ({
    downloadedBytes,
    totalBytes,
    totalBytesEstimate: null,
    speedBps,
    etaSeconds,
    percent: null,
  });

  it("clears stale live speed and eta when yt-dlp reports them as unavailable", () => {
    const tracker = newStreamTracker();
    accumulateProgress(tracker, line(50, 200, 10, 15));
    expect(accumulateProgress(tracker, line(75, 200))).toEqual({
      downloadedBytes: 75,
      totalBytes: 200,
      totalBytesEstimate: 200,
      speedBps: null,
      etaSeconds: null,
      percent: 37.5,
      stage: null,
    });
  });

  it("keeps job progress moving forward when the audio stream starts", () => {
    const tracker = newStreamTracker();
    accumulateProgress(tracker, line(200, 200));
    const atSwitch = accumulateProgress(tracker, line(10, 50));
    expect(atSwitch).toMatchObject({
      downloadedBytes: 210,
      totalBytes: 250,
      percent: 84,
      stage: "audio",
    });
    const done = accumulateProgress(tracker, line(50, 50));
    expect(done).toMatchObject({ downloadedBytes: 250, percent: 100 });
  });

  it("carries stream totals forward when a progress line omits them", () => {
    const tracker = newStreamTracker();
    accumulateProgress(tracker, line(50, 200));
    expect(accumulateProgress(tracker, line(80, null))).toMatchObject({
      downloadedBytes: 80,
      totalBytes: 200,
      percent: 40,
    });
  });
});

describe("retry helpers", () => {
  it("caps automatic whole-job retries", () => {
    expect(automaticRetryAttempts(0)).toBe(0);
    expect(automaticRetryAttempts(2)).toBe(2);
    expect(automaticRetryAttempts(10)).toBe(3);
  });

  it("backs off between attempts", () => {
    expect(retryDelayMs(1)).toBe(1500);
    expect(retryDelayMs(2)).toBe(3000);
    expect(retryDelayMs(3)).toBe(6000);
  });

  it("retries transient network failures", () => {
    expect(
      retryableFailureReason(
        1,
        "ERROR: HTTP Error 503: Service Unavailable",
        [],
      ),
    ).toBe("temporary network issue");
  });

  it("retries fragments that stayed unavailable after fragment retries", () => {
    expect(
      retryableFailureReason(
        1,
        "ERROR: fragment 12 not found, unable to continue",
        [],
      ),
    ).toBe("temporary network issue");
  });

  it("refreshes rejected media URLs without retrying ordinary access denials", () => {
    expect(
      retryableFailureReason(
        1,
        "ERROR: unable to download video data: HTTP Error 403: Forbidden",
        [],
      ),
    ).toBe("media URL rejected (HTTP 403)");
    expect(
      retryableFailureReason(1, "ERROR: HTTP Error 403: Forbidden", []),
    ).toBeNull();
  });

  it("does not retry permanent extraction failures", () => {
    expect(
      retryableFailureReason(
        1,
        "ERROR: Video unavailable. This video is private",
        [],
      ),
    ).toBeNull();
  });
});

describe("classifyDownloadFailure", () => {
  const cases: Array<[string, string, string[], string]> = [
    [
      "FFmpeg is missing",
      "ERROR: Postprocessing: ffmpeg and ffprobe not found",
      [],
      "FFmpeg is required to finish this download. Install FFmpeg and try again.",
    ],
    [
      "FFmpeg is missing for a merge",
      "ERROR: You have requested merging of multiple formats but ffmpeg is not installed. Aborting due to --abort-on-error",
      [],
      "FFmpeg is required to finish this download. Install FFmpeg and try again.",
    ],
    [
      "a merge of corrupt media",
      "ERROR: Postprocessing: Conversion failed!",
      [
        "[download] Got error: Failed to perform, curl: (7) CONNECT tunnel failed, response 502. Retrying (1/10)...",
        '[Merger] Merging formats into "/downloads/video.mkv"',
      ],
      "Merging or converting the downloaded media failed. The downloaded files may be incomplete; retry to download them again from scratch.",
    ],
    [
      "an unavailable fragment",
      "ERROR: fragment 12 not found, unable to continue",
      [],
      "A temporary network problem interrupted the download. Check your connection and try again.",
    ],
    [
      "login or cookies are required",
      "Sign in to confirm your age. Use --cookies-from-browser for authentication.",
      [],
      "This site needs you to be signed in. Sign in with your browser, choose that browser under Settings → General → Browser sign-in, then try again.",
    ],
    [
      "private, unavailable, or deleted videos",
      "ERROR: Video unavailable. This video is private",
      [],
      "This video is private, unavailable, or deleted. Verify the URL and access permissions.",
    ],
    [
      "DRM media",
      "ERROR: This stream uses Widevine DRM",
      [],
      "This media uses DRM and cannot be downloaded by Fetchlane.",
    ],
    [
      "geo-restricted videos",
      "This video is not available in your country",
      [],
      "This video is restricted in your region. Try a permitted region or another video.",
    ],
    [
      "rate limiting or blocking",
      "ERROR: HTTP Error 429: Too Many Requests (captcha required)",
      [],
      "Too many requests (HTTP 429). Pause other downloads from this site and wait before you try again.",
    ],
    [
      "media-server access denials after successful extraction",
      "ERROR: unable to download video data: HTTP Error 403: Forbidden",
      ["[info] Downloading 1 format(s): 394+140"],
      "The media server rejected this stream (HTTP 403). Retry to refresh its link, or download again with a different format.",
    ],
    [
      "disk full",
      "[Errno 28] No space left on device",
      [],
      "There is not enough disk space to save this download. Free space and try again.",
    ],
    [
      "destination permissions or paths",
      "ERROR: Permission denied: '/downloads/video.mp4'",
      [],
      "Cannot save the download. Check that the destination exists and is writable, then try again.",
    ],
    [
      "transient network failures",
      "ERROR: HTTP Error 503: Service Unavailable",
      [],
      "A temporary network problem interrupted the download. Check your connection and try again.",
    ],
    [
      "restriction words in an unsupported URL",
      "ERROR: Unsupported URL: https://example.com/forbidden?cookies=1",
      [],
      "This URL or format is not supported. Try another URL or choose a different format.",
    ],
    [
      "unsupported URLs or formats",
      "ERROR: Requested format is not available",
      [],
      "This URL or format is not supported. Try another URL or choose a different format.",
    ],
  ];

  it.each(cases)("classifies %s", (_name, lastLine, recentLines, expected) => {
    expect(classifyDownloadFailure(lastLine, recentLines)).toBe(expected);
  });

  it("uses recent stderr when the final line is only a generic error", () => {
    expect(
      classifyDownloadFailure("ERROR: download failed", [
        "[youtube] Extracting URL",
        "ERROR: This video is not available in your country",
      ]),
    ).toBe(
      "This video is restricted in your region. Try a permitted region or another video.",
    );
  });

  it("prefers the final attempt's lines and does not mutate the input", () => {
    const recent = ["ERROR: HTTP Error 503: Service Unavailable"];
    const snapshot = [...recent];
    expect(
      classifyDownloadFailure(
        "ERROR: Video unavailable. This video is private",
        recent,
      ),
    ).toBe(
      "This video is private, unavailable, or deleted. Verify the URL and access permissions.",
    );
    expect(recent).toEqual(snapshot);
  });

  it("keeps unknown failures concise and strips terminal control characters", () => {
    const raw = `ERROR: ${"x".repeat(500)}\u001b[31msecret\u001b[0m`;
    const message = classifyDownloadFailure(raw, []);

    expect(message).toMatch(/^yt-dlp failed: /);
    expect(message).not.toContain("\u001b");
    expect(message).not.toContain("secret");
    expect(message.length).toBeLessThanOrEqual(180);
  });

  it("has concise fallbacks when yt-dlp emits no stderr", () => {
    expect(classifyDownloadFailure(null, [], 1)).toBe(
      "yt-dlp exited with a download error. Try again.",
    );
    expect(classifyDownloadFailure(null, [], null)).toBe(
      "The download process stopped unexpectedly. Try again.",
    );
  });
});

describe("Manager startup and lifecycle", () => {
  it("holds queue dispatch until dependency setup succeeds", () => {
    let calls = 0;
    const ytdlp = {
      ensure: () => {
        calls++;
        return new Promise(() => {});
      },
    } as unknown as YtdlpBin;
    const manager = new Manager(ytdlp, 1, () => {});
    manager.setReady(false);
    manager.enqueue(baseSpec);
    manager.setMaxConcurrent(2);
    expect(calls).toBe(0);
    manager.setReady(true);
    expect(calls).toBe(1);
  });

  it("puts downloads interrupted by a crash back at the front of the queue", () => {
    const saved: Job[] = [];
    const db = fakeDb({
      loadActive: () => [
        jobFixture({ id: "waiting", state: "queued", queuePosition: 0 }),
        jobFixture({
          id: "crashed",
          state: "running",
          progress: {
            downloadedBytes: 50,
            totalBytes: 200,
            totalBytesEstimate: null,
            speedBps: 10,
            etaSeconds: 15,
            percent: 25,
          },
        }),
      ],
      upsert: (job: Job) => saved.push(cloneJob(job)),
    });

    const manager = new Manager(testYtdlp(), 0, () => {}, db);
    const crashed = manager.listJobs().find((job) => job.id === "crashed")!;

    expect(manager.queuedIds()).toEqual(["crashed", "waiting"]);
    expect(crashed).toMatchObject({ state: "queued", error: null });
    expect(crashed.progress.downloadedBytes).toBe(50);
    expect(crashed.progress.speedBps).toBeNull();
    expect(saved[0]?.state).toBe("queued");
  });

  it("restores persisted queued jobs in saved queue order", () => {
    const db = fakeDb({
      loadActive: () => [
        jobFixture({
          id: "job-a",
          state: "queued",
          queuePosition: 1,
          createdAt: 1,
        }),
        jobFixture({
          id: "job-b",
          state: "queued",
          queuePosition: 0,
          createdAt: 2,
        }),
      ],
      upsert: () => {},
    });

    const manager = new Manager(testYtdlp(), 0, () => {}, db);

    expect(manager.queuedIds()).toEqual(["job-b", "job-a"]);
  });

  it("starts persisted queued jobs after startup configuration is applied", () => {
    let ensureCalls = 0;
    const ytdlp = {
      proxyUrl: (override: string) => override,
      runtimeArgs: () => [],
      ensure: () => {
        ensureCalls++;
        return new Promise(() => {});
      },
    } as unknown as YtdlpBin;
    const db = fakeDb({
      loadActive: () => [jobFixture({ state: "queued", queuePosition: 0 })],
      upsert: () => {},
    });
    const manager = new Manager(ytdlp, 1, () => {}, db);

    expect(manager.queuedIds()).toEqual(["job-1"]);
    manager.setReady(true);

    expect(manager.queuedIds()).toEqual([]);
    expect(ensureCalls).toBe(1);
  });

  it("normalizes persisted pausing jobs back to paused on startup", () => {
    const saved: Job[] = [];
    const db = fakeDb({
      loadActive: () => [jobFixture({ state: "pausing" })],
      upsert: (job: Job) => saved.push(cloneJob(job)),
    });

    const manager = new Manager(testYtdlp(), 1, () => {}, db);

    expect(manager.listJobs()[0]?.state).toBe("paused");
    expect(saved[0]?.state).toBe("paused");
  });

  it("restores a mix of saved states into the right queue order", () => {
    const saved: Job[] = [];
    const db = fakeDb({
      loadActive: () => [
        jobFixture({ id: "late-crash", state: "running", createdAt: 5 }),
        jobFixture({ id: "second", state: "queued", queuePosition: 4 }),
        jobFixture({ id: "pausing", state: "pausing", queuePosition: 0 }),
        jobFixture({ id: "invalid", state: "failed", error: "bad spec" }),
        jobFixture({ id: "unplaced", state: "queued", queuePosition: null }),
        jobFixture({ id: "early-crash", state: "running", createdAt: 1 }),
        jobFixture({ id: "first", state: "queued", queuePosition: 2 }),
        jobFixture({ id: "paused", state: "paused" }),
      ],
      upsert: (job: Job) => saved.push(cloneJob(job)),
    });

    const manager = new Manager(testYtdlp(), 0, () => {}, db);
    const state = (id: string) =>
      manager.listJobs().find((job) => job.id === id)?.state;

    expect(manager.queuedIds()).toEqual([
      "early-crash",
      "late-crash",
      "first",
      "second",
      "unplaced",
    ]);
    expect(state("pausing")).toBe("paused");
    expect(state("paused")).toBe("paused");
    expect(state("invalid")).toBe("failed");
    expect(
      saved
        .filter((job) => ["invalid", "pausing"].includes(job.id))
        .map((job) => [job.id, job.state]),
    ).toEqual([
      ["pausing", "paused"],
      ["invalid", "failed"],
    ]);
  });

  it("pauses a preparing job before yt-dlp starts", async () => {
    let resolveEnsure: (value: { path: string; version: string }) => void;
    const ensureReady = new Promise<{ path: string; version: string }>(
      (resolve) => {
        resolveEnsure = resolve;
      },
    );
    const ytdlp = {
      proxyUrl: (override: string) => override,
      runtimeArgs: () => [],
      ensure: () => ensureReady,
    } as unknown as YtdlpBin;
    const manager = new Manager(ytdlp, 1, () => {});
    manager.enqueue({ ...baseSpec, extraArgs: [] });

    manager.pause(manager.listJobs()[0]!.id);
    expect(manager.listJobs()[0]?.state).toBe("paused");
    resolveEnsure!({ path: "yt-dlp", version: "test" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(manager.listJobs()[0]?.state).toBe("paused");
  });

  it("resumes paused jobs by requeueing the same job", () => {
    const saved: Job[] = [];
    const db = fakeDb({
      loadActive: () => [jobFixture({ state: "paused" })],
      upsert: (job: Job) => saved.push(cloneJob(job)),
    });
    const manager = new Manager(testYtdlp(), 0, () => {}, db);

    manager.resume("job-1");

    const lastSaved = saved[saved.length - 1];
    expect(manager.listJobs()[0]?.state).toBe("queued");
    expect(manager.listJobs()[0]?.queuePosition).toBe(0);
    expect(lastSaved?.id).toBe("job-1");
    expect(lastSaved?.state).toBe("queued");
    expect(lastSaved?.queuePosition).toBe(0);
  });

  it("clears queue position when pausing a queued job", () => {
    const saved: Job[] = [];
    const db = fakeDb({
      loadActive: () => [],
      upsert: (job: Job) => saved.push(cloneJob(job)),
    });
    const manager = new Manager(testYtdlp(), 0, () => {}, db);
    const id = manager.enqueue({ ...baseSpec, extraArgs: [] });

    manager.pause(id);

    const job = manager.listJobs()[0];
    const lastSaved = saved[saved.length - 1];
    expect(job?.state).toBe("paused");
    expect(job?.queuePosition).toBeNull();
    expect(lastSaved?.queuePosition).toBeNull();
  });

  it("pauseAll pauses queued jobs and leaves already paused jobs alone", () => {
    const manager = new Manager(testYtdlp(), 0, () => {});
    const first = manager.enqueue({ ...baseSpec, extraArgs: [] });
    const second = manager.enqueue({ ...baseSpec, extraArgs: [] });
    manager.pause(second);

    manager.pauseAll();

    expect(manager.listJobs().find((j) => j.id === first)?.state).toBe(
      "paused",
    );
    expect(manager.listJobs().find((j) => j.id === second)?.state).toBe(
      "paused",
    );
    expect(manager.queuedIds()).toEqual([]);
  });

  it("keeps a preparing job cancelled when yt-dlp becomes available later", async () => {
    let resolveEnsure: (value: { path: string; version: string }) => void;
    const ensureReady = new Promise<{ path: string; version: string }>(
      (resolve) => {
        resolveEnsure = resolve;
      },
    );
    const ytdlp = {
      proxyUrl: (override: string) => override,
      runtimeArgs: () => [],
      ensure: () => ensureReady,
    } as unknown as YtdlpBin;
    const manager = new Manager(ytdlp, 1, () => {});
    const id = manager.enqueue({ ...baseSpec, extraArgs: [] });

    manager.cancel(id);
    expect(manager.listJobs()[0]?.state).toBe("cancelled");
    resolveEnsure!({ path: "yt-dlp", version: "test" });
    await Promise.resolve();
    expect(manager.listJobs()[0]?.state).toBe("cancelled");
  });
});

describe("Manager queue and history APIs", () => {
  it("adds and persists a batch with one event and one database write", () => {
    const savedBatches: Job[][] = [];
    const events: Array<{ channel: string; data: unknown }> = [];
    const manager = new Manager(
      testYtdlp(),
      0,
      (channel, data) => events.push({ channel, data }),
      fakeDb({
        upsertMany: (jobs: Job[]) => savedBatches.push(jobs.map(cloneJob)),
      }),
    );

    const ids = manager.enqueueMany(
      Array.from({ length: 3 }, (_, index) => ({
        ...baseSpec,
        url: `https://example.com/video-${index}`,
      })),
    );

    expect(ids).toHaveLength(3);
    expect(manager.queuedIds()).toEqual(ids);
    expect(manager.listJobs().map((job) => job.queuePosition)).toEqual([
      0, 1, 2,
    ]);
    expect(savedBatches).toHaveLength(1);
    expect(savedBatches[0]?.map((job) => job.id)).toEqual(ids);
    expect(events).toEqual([
      {
        channel: "job://added",
        data: { jobs: manager.listJobs() },
      },
    ]);
  });

  it("reports shifted queue positions as one batched event", () => {
    const events: Array<{ channel: string; data: unknown }> = [];
    const manager = new Manager(testYtdlp(), 0, (channel, data) =>
      events.push({ channel, data }),
    );
    const ids = Array.from({ length: 20 }, () =>
      manager.enqueue({ ...baseSpec, extraArgs: [] }),
    );
    events.length = 0;

    manager.reorderQueue([ids[19]!, ...ids.slice(0, 19)]);

    const positionEvents = events.filter(
      (event) => event.channel === "job://positions",
    );
    expect(events).toHaveLength(1);
    expect(positionEvents).toHaveLength(1);
    expect(
      (positionEvents[0]!.data as { positions: Array<[string, number]> })
        .positions,
    ).toHaveLength(20);
  });

  it("starts a job without renumbering or rewriting the rest of the queue", () => {
    const events: Array<{ channel: string; data: unknown }> = [];
    const saved: Job[] = [];
    const savedBatches: Job[][] = [];
    const ytdlp = {
      proxyUrl: (override: string) => override,
      runtimeArgs: () => [],
      ensure: () => new Promise(() => {}),
    } as unknown as YtdlpBin;
    const manager = new Manager(
      ytdlp,
      0,
      (channel, data) => events.push({ channel, data }),
      fakeDb({
        upsert: (job: Job) => saved.push(cloneJob(job)),
        upsertMany: (jobs: Job[]) => savedBatches.push(jobs.map(cloneJob)),
      }),
    );
    const ids = manager.enqueueMany(
      Array.from({ length: 5 }, () => ({ ...baseSpec, extraArgs: [] })),
    );
    events.length = 0;
    saved.length = 0;
    savedBatches.length = 0;

    manager.setMaxConcurrent(1);

    expect(manager.queuedIds()).toEqual(ids.slice(1));
    expect(manager.listJobs().map((job) => job.queuePosition)).toEqual([
      null,
      1,
      2,
      3,
      4,
    ]);
    expect(saved).toEqual([]);
    expect(savedBatches).toEqual([]);
    expect(events).toEqual([
      { channel: "job://positions", data: { positions: [[ids[0], null]] } },
    ]);

    const later = manager.enqueue({ ...baseSpec, extraArgs: [] });
    expect(
      manager.listJobs().find((job) => job.id === later)?.queuePosition,
    ).toBe(5);
  });

  it("requeues after the last queued job even when positions have gaps", () => {
    const manager = new Manager(testYtdlp(), 0, () => {});
    const [first, second, third] = manager.enqueueMany(
      Array.from({ length: 3 }, () => ({ ...baseSpec, extraArgs: [] })),
    );
    manager.pause(first!);
    manager.pause(second!);

    manager.resume(first!);

    expect(manager.queuedIds()).toEqual([third, first]);
    const positions = new Map(
      manager.listJobs().map((job) => [job.id, job.queuePosition]),
    );
    expect(positions.get(third!)).toBe(2);
    expect(positions.get(first!)).toBe(3);
    expect(positions.get(second!)).toBeNull();
  });

  it("reorders exactly the queued set and persists authoritative positions", () => {
    const savedOrders: string[][] = [];
    const saved: Job[] = [];
    const db = fakeDb({
      loadActive: () => [],
      upsert: (job: Job) => saved.push(cloneJob(job)),
      setQueueOrder: (ids: string[]) => savedOrders.push([...ids]),
    });
    const manager = new Manager(testYtdlp(), 0, () => {}, db);
    const ids = [
      manager.enqueue({ ...baseSpec, extraArgs: [] }),
      manager.enqueue({ ...baseSpec, extraArgs: [] }),
      manager.enqueue({ ...baseSpec, extraArgs: [] }),
    ];

    expect(manager.reorderQueue([ids[2]!, ids[0]!, ids[1]!])).toEqual([
      ids[2],
      ids[0],
      ids[1],
    ]);
    expect(manager.queuedIds()).toEqual([ids[2], ids[0], ids[1]]);
    expect(manager.listJobs().map((job) => job.queuePosition)).toEqual([
      1, 2, 0,
    ]);
    expect(savedOrders).toEqual([[ids[2], ids[0], ids[1]]]);
  });

  it("rejects duplicate and unknown reorder ids without changing order", () => {
    const manager = new Manager(testYtdlp(), 0, () => {});
    const first = manager.enqueue({ ...baseSpec, extraArgs: [] });
    const second = manager.enqueue({ ...baseSpec, extraArgs: [] });

    expect(() => manager.reorderQueue([first, first])).toThrow();
    expect(() => manager.reorderQueue([first, "stale"])).toThrow();
    expect(manager.queuedIds()).toEqual([first, second]);
  });

  it("reconciles an order whose jobs already left the queue", () => {
    const manager = new Manager(testYtdlp(), 0, () => {});
    const first = manager.enqueue({ ...baseSpec, extraArgs: [] });
    const second = manager.enqueue({ ...baseSpec, extraArgs: [] });
    const third = manager.enqueue({ ...baseSpec, extraArgs: [] });
    manager.pause(second);

    expect(manager.reorderQueue([third, second, first])).toEqual([
      third,
      first,
    ]);
    expect(manager.queuedIds()).toEqual([third, first]);
  });

  it("leaves queued jobs the caller never saw in their existing slots", () => {
    const manager = new Manager(testYtdlp(), 0, () => {});
    const first = manager.enqueue({ ...baseSpec, extraArgs: [] });
    const second = manager.enqueue({ ...baseSpec, extraArgs: [] });
    const third = manager.enqueue({ ...baseSpec, extraArgs: [] });

    expect(manager.reorderQueue([second, first])).toEqual([
      second,
      first,
      third,
    ]);
  });

  it("keeps incognito queue entries, history, and retry logs out of disk storage", async () => {
    const directory = mkdtempSync(join(tmpdir(), "fetchlane-incognito-"));
    const db = new JobsDb(directory);
    const logDir = join(directory, "logs");
    const logs = new JobLogFiles(logDir);
    try {
      const manager = new Manager(testYtdlp(), 0, () => {}, db, logs);
      const regular = manager.enqueue(baseSpec);
      const [privateId] = manager.enqueueMany(
        [{ ...baseSpec, title: "Private" }],
        true,
      );
      expect(privateId).toBeDefined();
      manager.reorderQueue([privateId!, regular]);
      expect(db.loadActive().map((job) => job.id)).toEqual([regular]);
      manager.cancel(privateId!);
      manager.retry(privateId!);
      manager.cancel(privateId!);
      expect(
        manager.historyPage("private", 0, 10).jobs.map((job) => job.id),
      ).toEqual([privateId]);
      expect(db.historyPage("", 0, 10).total).toBe(0);
      expect(db.get(privateId!)).toBeUndefined();
      expect(readdirSync(logDir)).toEqual([]);
      const restarted = new Manager(testYtdlp(), 0, () => {}, db, logs);
      expect(restarted.historyPage("", 0, 10).total).toBe(0);
      expect(await manager.clearTerminalHistory()).toBe(1);
    } finally {
      db.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("clears and prunes only terminal history", async () => {
    const dbCalls = { clear: 0, prune: 0 };
    const db = fakeDb({
      loadActive: () => [
        jobFixture({ id: "done-old", state: "completed", finishedAt: 10 }),
        jobFixture({ id: "done-new", state: "failed", finishedAt: 200 }),
        jobFixture({ id: "queued", state: "queued", queuePosition: 0 }),
      ],
      upsert: () => {},
      terminalJobs: (cutoff) => {
        if (cutoff === undefined) {
          dbCalls.clear++;
          return [
            jobFixture({ id: "done-new", state: "failed", finishedAt: 200 }),
          ];
        }
        dbCalls.prune++;
        return [
          jobFixture({ id: "done-old", state: "completed", finishedAt: 10 }),
        ];
      },
    });
    const manager = new Manager(testYtdlp(), 0, () => {}, db);

    expect(await manager.pruneTerminalHistory(100)).toBe(1);
    expect(manager.listJobs().map((job) => job.id)).toEqual([
      "done-new",
      "queued",
    ]);
    expect(dbCalls.prune).toBe(1);
    expect(await manager.clearTerminalHistory()).toBe(1);
    expect(manager.listJobs().map((job) => job.id)).toEqual(["queued"]);
    expect(dbCalls.clear).toBe(1);
  });

  it("holds a job that was locating yt-dlp when a tool update began", async () => {
    let located!: () => void;
    const ensure = vi.fn(
      () =>
        new Promise<{ path: string; version: string }>((resolve) => {
          located = () => resolve({ path: "yt-dlp", version: "test" });
        }),
    );
    const ytdlp = { ...testYtdlp(), ensure } as unknown as YtdlpBin;
    const manager = new Manager(ytdlp, 1, () => {});
    const [id] = manager.enqueueMany([{ ...baseSpec, extraArgs: [] }]);
    await new Promise((resolve) => setImmediate(resolve));
    expect(ensure).toHaveBeenCalledOnce();

    // The tool manager sees nothing running and starts replacing yt-dlp.
    expect(manager.hasRunningDownloads()).toBe(false);
    manager.setReady(false);
    located();
    await new Promise((resolve) => setImmediate(resolve));

    expect(manager.listJobs()[0]?.state).toBe("queued");
    expect(manager.queuedIds()).toEqual([id]);
  });

  it.each([
    ["0", "1"],
    ["1", "0"],
  ])(
    "returns held-back jobs to the queue in the order they were taken (%s first)",
    async (first, second) => {
      const located = new Map<string, () => void>();
      let calls = 0;
      const ensure = vi.fn(
        () =>
          new Promise<{ path: string; version: string }>((resolve) => {
            located.set(String(calls++), () =>
              resolve({ path: "yt-dlp", version: "test" }),
            );
          }),
      );
      const ytdlp = { ...testYtdlp(), ensure } as unknown as YtdlpBin;
      const manager = new Manager(ytdlp, 2, () => {});
      const ids = manager.enqueueMany(
        ["a", "b", "c"].map((name) => ({
          ...baseSpec,
          url: `https://example.com/${name}`,
          extraArgs: [],
        })),
      );
      await new Promise((resolve) => setImmediate(resolve));
      expect(ensure).toHaveBeenCalledTimes(2);

      manager.setReady(false);
      // Each job returns on its own, in either order.
      located.get(first)!();
      await new Promise((resolve) => setImmediate(resolve));
      located.get(second)!();
      await new Promise((resolve) => setImmediate(resolve));
      expect(manager.queuedIds()).toEqual(ids);
    },
  );

  it("merges per-job network options over the global snapshot", () => {
    const network = resolveNetworkOptions(
      { retries: 7, proxy: "http://job-proxy" },
      {
        rateLimit: "1M",
        retries: 4,
        concurrentFragments: 2,
        proxy: "http://global-proxy",
      },
    );
    const args = buildDownloadArgs({ ...baseSpec, extraArgs: [] }, network, {
      forceOverwrites: false,
      runtimeArgs: [],
    });

    expect(args).toContain("--limit-rate");
    expect(args).toContain("1M");
    expect(args).toContain("--retries");
    expect(args[args.indexOf("--retries") + 1]).toBe("7");
    expect(args[args.indexOf("--fragment-retries") + 1]).toBe("7");
    expect(args).toContain("--abort-on-unavailable-fragments");
    expect(args).toContain("fragment:exp=1:30");
    expect(args).toContain("http://job-proxy");
    expect(args[args.indexOf("-N") + 1]).toBe("2");
  });
});
