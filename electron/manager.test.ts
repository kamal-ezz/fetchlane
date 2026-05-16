import { describe, expect, it } from "vitest";
import {
  automaticRetryAttempts,
  type Job,
  Manager,
  mergeProgress,
  parseOutputPath,
  parseProgressLine,
  retryDelayMs,
  retryableFailureReason,
} from "./manager";
import type { YtdlpBin } from "./ytdlp";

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
    cookiesArgs: () => [],
    ensure: async () => ({ path: "yt-dlp", version: "test" }),
    setCookiesFromBrowser: () => {},
  } as unknown as YtdlpBin;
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
});

describe("mergeProgress", () => {
  it("clears stale live speed and eta when yt-dlp reports them as unavailable", () => {
    expect(
      mergeProgress(
        {
          downloadedBytes: 50,
          totalBytes: 200,
          totalBytesEstimate: null,
          speedBps: 10,
          etaSeconds: 15,
          percent: 25,
        },
        {
          downloadedBytes: 75,
          totalBytes: 200,
          totalBytesEstimate: null,
          speedBps: null,
          etaSeconds: null,
          percent: 37.5,
        },
      ),
    ).toEqual({
      downloadedBytes: 75,
      totalBytes: 200,
      totalBytesEstimate: null,
      speedBps: null,
      etaSeconds: null,
      percent: 37.5,
    });
  });

  it("resets stale totals when a playlist or retry starts a new transfer", () => {
    expect(
      mergeProgress(
        {
          downloadedBytes: 200,
          totalBytes: 200,
          totalBytesEstimate: null,
          speedBps: 10,
          etaSeconds: 0,
          percent: 100,
        },
        {
          downloadedBytes: 10,
          totalBytes: null,
          totalBytesEstimate: null,
          speedBps: null,
          etaSeconds: null,
          percent: null,
        },
      ),
    ).toEqual({
      downloadedBytes: 10,
      totalBytes: null,
      totalBytesEstimate: null,
      speedBps: null,
      etaSeconds: null,
      percent: null,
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
      retryableFailureReason(1, "ERROR: HTTP Error 503: Service Unavailable", []),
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
    const db = {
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
    };

    const manager = new Manager(testYtdlp(), 1, () => {}, db as never);
    const [job] = manager.listJobs();

    expect(job.state).toBe("paused");
    expect(job.progress.downloadedBytes).toBe(50);
    expect(job.progress.speedBps).toBeNull();
    expect(saved[0]?.state).toBe("paused");
  });

  it("restores persisted queued jobs in saved queue order", () => {
    const db = {
      loadAll: () => [
        jobFixture({ id: "job-a", state: "queued", queuePosition: 1, createdAt: 1 }),
        jobFixture({ id: "job-b", state: "queued", queuePosition: 0, createdAt: 2 }),
      ],
      upsert: () => {},
    };

    const manager = new Manager(testYtdlp(), 0, () => {}, db as never);

    expect(manager.queuedIds()).toEqual(["job-b", "job-a"]);
  });

  it("normalizes persisted pausing jobs back to paused on startup", () => {
    const saved: Job[] = [];
    const db = {
      loadAll: () => [jobFixture({ state: "pausing" })],
      upsert: (job: Job) => saved.push(cloneJob(job)),
    };

    const manager = new Manager(testYtdlp(), 1, () => {}, db as never);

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
      cookiesArgs: () => [],
      ensure: () => ensureReady,
      setCookiesFromBrowser: () => {},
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
    const db = {
      loadAll: () => [jobFixture({ state: "paused" })],
      upsert: (job: Job) => saved.push(cloneJob(job)),
    };
    const manager = new Manager(testYtdlp(), 0, () => {}, db as never);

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
    const db = {
      loadAll: () => [],
      upsert: (job: Job) => saved.push(cloneJob(job)),
    };
    const manager = new Manager(testYtdlp(), 0, () => {}, db as never);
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

    expect(manager.listJobs().find((j) => j.id === first)?.state).toBe("paused");
    expect(manager.listJobs().find((j) => j.id === second)?.state).toBe("paused");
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
      cookiesArgs: () => [],
      ensure: () => ensureReady,
      setCookiesFromBrowser: () => {},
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
