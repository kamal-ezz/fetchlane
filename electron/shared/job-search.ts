import type { Job } from "./job.types";

export function filterJobsByQuery(jobs: Job[], value: string): Job[] {
  const query = value.trim().toLowerCase();
  if (!query) return jobs;
  return jobs.filter((job) =>
    [
      job.spec.title,
      job.spec.url,
      job.spec.collection?.title,
      job.error,
      job.outputFile,
      job.state,
    ].some((candidate) => candidate?.toLowerCase().includes(query)),
  );
}
