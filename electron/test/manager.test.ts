import { describe, expect, it, vi } from "vitest";
import { Manager } from "../services/manager";
import {
  runDirectAttempts,
  runHlsAttempts,
} from "../services/native-job-runner";
import type { JobsDb } from "../services/db";
import type { DirectDownloadCheckpoint } from "../services/direct-download.types";
import type { HlsDownloadCheckpoint } from "../services/hls-download.types";
import type { Job } from "../services/manager.types";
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

vi.mock("../services/native-job-runner", () => ({
  runDirectAttempts: vi.fn(),
  runHlsAttempts: vi.fn(),
}));

const baseSpec = {
  url: "https://example.com/video",
  format: null,
  outputTemplate: null,
  outputDir: "/tmp",
  presetId: null,
  extraArgs: [],
  title: null,
  playlistItems: null,
};

function testYtdlp(): YtdlpBin {
  return {
    cookiesArgsForUrl: async () => [],
    proxyUrl: (override: string) => override,
    ensure: async () => ({ path: "yt-dlp", version: "test" }),
  } as unknown as YtdlpBin;
}

function fakeDb(overrides: Partial<JobsDb> = {}): JobsDb {
  return {
    loadAll: () => [],
    upsert: () => {},
    upsertMany: () => {},
    delete: () => {},
    deleteTerminalJobs: () => 0,
    deleteTerminalJobsBefore: () => 0,
    setQueueOrder: () => {},
    kvGet: () => null,
    kvSet: () => {},
    kvSetMany: () => {},
    close: () => {},
    loadDirectDownload: () => null,
    saveDirectDownload: () => {},
    deleteDirectDownload: () => {},
    loadHlsDownload: () => null,
    saveHlsDownload: () => {},
    deleteHlsDownload: () => {},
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

describe("native checkpoint lifecycle", () => {
  type Engine = "hls" | "direct";
  type Outcome = "failed" | "completed" | "cancelled";

  function hlsCheckpoint(jobId: string): HlsDownloadCheckpoint {
    return {
      jobId,
      sourceUrl: "https://media.example.com/master.m3u8",
      mediaUrl: "https://media.example.com/media.m3u8",
      outputPath: "/tmp/video.mp4",
      workDir: "/tmp/.video.mp4.hls",
      fingerprint: "fingerprint",
      completed: ["segment-00000000"],
      phase: "downloading",
    };
  }

  function directCheckpoint(jobId: string): DirectDownloadCheckpoint {
    return {
      jobId,
      url: "https://media.example.com/video.mp4",
      tempPath: `/tmp/.video.mp4.${jobId}.part`,
      outputPath: "/tmp/video.mp4",
      etag: null,
      lastModified: null,
      totalBytes: 100,
      parts: [],
      phase: "downloading",
    };
  }

  async function runJobWithOutcome(engine: Engine, state: Outcome) {
    const deleted: string[] = [];
    const record = (id: string) => {
      deleted.push(id);
    };
    const db = fakeDb(
      engine === "hls"
        ? { deleteHlsDownload: record }
        : { deleteDirectDownload: record },
    );
    const states: string[] = [];
    const manager = new Manager(
      testYtdlp(),
      1,
      (channel, data) => {
        if (channel === "job://state") {
          states.push((data as { state: string }).state);
        }
      },
      db,
    );
    const id = manager.enqueue({ ...baseSpec, downloadEngine: engine });
    const errorMessage = state === "failed" ? "Temporary network issue." : null;
    if (engine === "hls") {
      vi.mocked(runHlsAttempts).mockResolvedValue({
        state,
        errorMessage,
        fallbackReason: null,
        checkpoint: hlsCheckpoint(id),
      });
    } else {
      vi.mocked(runDirectAttempts).mockResolvedValue({
        state,
        errorMessage,
        checkpoint: directCheckpoint(id),
      });
    }
    manager.start();
    await vi.waitFor(() => expect(states).toContain(state));
    return { deleted, id, manager, states };
  }

  it.each(["hls", "direct"] as const)(
    "keeps a failed %s job's partial data so a retry can resume",
    async (engine) => {
      const { deleted } = await runJobWithOutcome(engine, "failed");

      expect(deleted).toEqual([]);
    },
  );

  it.each([
    ["hls", "completed"],
    ["hls", "cancelled"],
    ["direct", "completed"],
    ["direct", "cancelled"],
  ] as const)(
    "reclaims %s partial data once a job is %s",
    async (engine, state) => {
      const { deleted, id } = await runJobWithOutcome(engine, state);

      expect(deleted).toEqual([id]);
    },
  );

  it("retries a failed job under its original id so the checkpoint is found", async () => {
    const { deleted, id, manager, states } = await runJobWithOutcome(
      "hls",
      "failed",
    );
    states.length = 0;

    manager.retry(id);

    expect(manager.listJobs().map((job) => job.id)).toEqual([id]);
    expect(states).toContain("queued");
    expect(deleted).toEqual([]);
  });

  it("ignores a retry for a job that has not failed", async () => {
    const { id, manager, states } = await runJobWithOutcome("hls", "completed");
    states.length = 0;

    manager.retry(id);

    expect(states).toEqual([]);
  });

  it("keeps the data of a job retried while an earlier job is discarded", async () => {
    const deleted: string[] = [];
    let manager!: InstanceType<typeof Manager>;
    let retryTarget = "";
    const db = fakeDb({
      deleteHlsDownload: (id: string) => {
        deleted.push(id);
        // Land the retry mid-sweep, while the first job is being discarded.
        if (retryTarget && id !== retryTarget) manager.retry(retryTarget);
      },
    });
    const states: string[] = [];
    manager = new Manager(
      testYtdlp(),
      1,
      (channel, data) => {
        if (channel === "job://state") {
          states.push((data as { state: string }).state);
        }
      },
      db,
    );
    // The retried run stays in flight, so the job cannot fail again and land
    // back in the sweep's sights before the loop reaches it.
    let releaseRetry!: () => void;
    const retryRun = new Promise<never>(() => {});
    const settled = new Promise<void>((resolve) => {
      releaseRetry = resolve;
    });
    let attempts = 0;
    vi.mocked(runHlsAttempts).mockImplementation(async (options) => {
      if (++attempts > 2) await Promise.race([retryRun, settled]);
      return {
        state: "failed",
        errorMessage: "Temporary network issue.",
        fallbackReason: null,
        checkpoint: hlsCheckpoint(options.jobId),
      };
    });
    const first = manager.enqueue({ ...baseSpec, downloadEngine: "hls" });
    retryTarget = manager.enqueue({ ...baseSpec, downloadEngine: "hls" });
    manager.start();
    await vi.waitFor(() =>
      expect(states.filter((state) => state === "failed")).toHaveLength(2),
    );

    try {
      expect(await manager.pruneStaleDownloadData(Date.now() + 1)).toBe(1);
      expect(deleted).toEqual([first]);
    } finally {
      releaseRetry();
    }
  });

  it("reclaims partial data only once a failed job is older than the cutoff", async () => {
    const { deleted, id, manager } = await runJobWithOutcome("hls", "failed");
    const finishedAt = manager.listJobs()[0].finishedAt as number;

    await manager.pruneStaleDownloadData(finishedAt);
    expect(deleted).toEqual([]);

    await manager.pruneStaleDownloadData(finishedAt + 1);
    expect(deleted).toEqual([id]);
    // The history record itself is governed by history retention, not this.
    expect(manager.listJobs().map((job) => job.id)).toEqual([id]);
  });
});

describe("native engine boundaries", () => {
  it("does not fall back to yt-dlp when a native job has an unsupported proxy", async () => {
    vi.mocked(runDirectAttempts).mockClear();
    const ensure = vi.fn(async () => ({
      path: "yt-dlp",
      version: "test",
      source: "system" as const,
    }));
    const states: Array<{ state: string; error: string | null }> = [];
    const manager = new Manager(
      { ...testYtdlp(), ensure } as YtdlpBin,
      1,
      (channel, data) => {
        if (channel === "job://state") {
          states.push(data as { state: string; error: string | null });
        }
      },
    );
    manager.enqueue({
      ...baseSpec,
      downloadEngine: "direct",
      networkOptions: { proxy: "http://proxy.example.com" },
    });

    manager.start();

    await vi.waitFor(() =>
      expect(states).toContainEqual(
        expect.objectContaining({
          state: "failed",
          error: expect.stringContaining("native downloader"),
        }),
      ),
    );
    expect(ensure).not.toHaveBeenCalled();
    expect(runDirectAttempts).not.toHaveBeenCalled();
  });
});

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
      "login or cookies are required",
      "Sign in to confirm your age. Use --cookies-from-browser for authentication.",
      [],
      "This download needs a signed-in session. Open the URL in Fetchlane’s browser, sign in, then try again.",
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
      "The site is rate-limiting or blocking automated access. Try again later or use login cookies.",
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

describe("Manager shutdown helpers", () => {
  it("counts and cancels queued unfinished jobs", async () => {
    const manager = new Manager(testYtdlp(), 0, () => {});
    manager.enqueue({ ...baseSpec, extraArgs: [] });

    expect(manager.unfinishedCount()).toBe(1);
    await manager.cancelUnfinishedAndWait();
    expect(manager.unfinishedCount()).toBe(0);
    expect(manager.listJobs()[0]?.state).toBe("cancelled");
  });

  it("restores unfinished persisted jobs as paused", () => {
    const saved: Job[] = [];
    const db = fakeDb({
      loadAll: () => [
        jobFixture({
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

    const manager = new Manager(testYtdlp(), 1, () => {}, db);
    const [job] = manager.listJobs();

    expect(job.state).toBe("paused");
    expect(job.progress.downloadedBytes).toBe(50);
    expect(job.progress.speedBps).toBeNull();
    expect(saved[0]?.state).toBe("paused");
  });

  it("restores persisted queued jobs in saved queue order", () => {
    const db = fakeDb({
      loadAll: () => [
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
      cookiesArgsForUrl: async () => [],
      proxyUrl: (override: string) => override,
      ensure: () => {
        ensureCalls++;
        return new Promise(() => {});
      },
    } as unknown as YtdlpBin;
    const db = fakeDb({
      loadAll: () => [jobFixture({ state: "queued", queuePosition: 0 })],
      upsert: () => {},
    });
    const manager = new Manager(ytdlp, 1, () => {}, db);

    expect(manager.queuedIds()).toEqual(["job-1"]);
    manager.start();

    expect(manager.queuedIds()).toEqual([]);
    expect(ensureCalls).toBe(1);
  });

  it("normalizes persisted pausing jobs back to paused on startup", () => {
    const saved: Job[] = [];
    const db = fakeDb({
      loadAll: () => [jobFixture({ state: "pausing" })],
      upsert: (job: Job) => saved.push(cloneJob(job)),
    });

    const manager = new Manager(testYtdlp(), 1, () => {}, db);

    expect(manager.listJobs()[0]?.state).toBe("paused");
    expect(saved[0]?.state).toBe("paused");
  });

  it("pauses a preparing job before yt-dlp starts", async () => {
    let resolveEnsure: (value: { path: string; version: string }) => void;
    const ensureReady = new Promise<{ path: string; version: string }>(
      (resolve) => {
        resolveEnsure = resolve;
      },
    );
    const ytdlp = {
      cookiesArgsForUrl: async () => [],
      proxyUrl: (override: string) => override,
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
      loadAll: () => [jobFixture({ state: "paused" })],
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
      loadAll: () => [],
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
      cookiesArgsForUrl: async () => [],
      proxyUrl: (override: string) => override,
      ensure: () => ensureReady,
    } as unknown as YtdlpBin;
    const manager = new Manager(ytdlp, 1, () => {});
    manager.enqueue({ ...baseSpec, extraArgs: [] });

    const shutdown = manager.cancelUnfinishedAndWait();
    expect(manager.listJobs()[0]?.state).toBe("cancelled");
    resolveEnsure!({ path: "yt-dlp", version: "test" });
    await shutdown;
    expect(manager.listJobs()[0]?.state).toBe("cancelled");
  });
});

describe("Manager queue and history APIs", () => {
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

  it("reorders exactly the queued set and persists authoritative positions", () => {
    const savedOrders: string[][] = [];
    const saved: Job[] = [];
    const db = fakeDb({
      loadAll: () => [],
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

  it("clears and prunes only terminal history", () => {
    const dbCalls = { clear: 0, prune: 0 };
    const db = fakeDb({
      loadAll: () => [
        jobFixture({ id: "done-old", state: "completed", finishedAt: 10 }),
        jobFixture({ id: "done-new", state: "failed", finishedAt: 200 }),
        jobFixture({ id: "queued", state: "queued", queuePosition: 0 }),
      ],
      upsert: () => {},
      deleteTerminalJobs: () => {
        dbCalls.clear++;
        return 2;
      },
      deleteTerminalJobsBefore: () => {
        dbCalls.prune++;
        return 1;
      },
    });
    const manager = new Manager(testYtdlp(), 0, () => {}, db);

    expect(manager.pruneTerminalHistory(100)).toBe(1);
    expect(manager.listJobs().map((job) => job.id)).toEqual([
      "done-new",
      "queued",
    ]);
    expect(dbCalls.prune).toBe(1);
    expect(manager.clearTerminalHistory()).toBe(1);
    expect(manager.listJobs().map((job) => job.id)).toEqual(["queued"]);
    expect(dbCalls.clear).toBe(1);
  });

  it("merges per-job network options over the global snapshot", async () => {
    const manager = new Manager(testYtdlp(), 0, () => {});
    manager.setNetworkOptions({
      rateLimit: "1M",
      retries: 4,
      concurrentFragments: 2,
      proxy: "http://global-proxy",
    });
    const buildArgs = (
      manager as unknown as {
        buildArgs: (
          spec: typeof baseSpec & { networkOptions?: object },
        ) => Promise<string[]>;
      }
    ).buildArgs.bind(manager);
    const args = await buildArgs({
      ...baseSpec,
      extraArgs: [],
      networkOptions: { retries: 7, proxy: "http://job-proxy" },
    });

    expect(args).toContain("--limit-rate");
    expect(args).toContain("1M");
    expect(args).toContain("--retries");
    expect(args[args.indexOf("--retries") + 1]).toBe("7");
    expect(args[args.indexOf("--fragment-retries") + 1]).toBe("7");
    expect(args).toContain("http://job-proxy");
    expect(args[args.indexOf("-N") + 1]).toBe("2");
  });
});
