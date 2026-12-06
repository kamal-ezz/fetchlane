import type { Job } from "@/lib/types";
import { emptyProgress } from "@shared/job.types";

export function jobFixture(id: string, overrides: Partial<Job> = {}): Job {
  return {
    id,
    state: "running",
    spec: {
      url: "https://example.com/video",
      format: null,
      outputTemplate: null,
      outputDir: "/tmp",
      extraArgs: [],
      title: null,
      playlistItems: null,
    },
    progress: emptyProgress(),
    logTail: [],
    error: null,
    outputFile: null,
    queuePosition: null,
    createdAt: 1,
    finishedAt: null,
    ...overrides,
  };
}
