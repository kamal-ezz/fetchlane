import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import type { Job } from "@/lib/types";

export default function QueueItemDetails({ job }: { job: Job }) {
  return (
    <Card className="bg-input/70">
      <CardContent className="p-[0.8rem]">
        <dl
          className="m-0 grid grid-cols-2 gap-x-4 gap-y-[0.55rem] max-sm:grid-cols-1"
          id={`${job.id}-details`}
        >
          <Detail label="Source" title={job.spec.url}>
            {job.spec.url}
          </Detail>
          <Detail label="Preset">{job.spec.presetId ?? "Custom"}</Detail>
          <Detail label="Format">
            <code>{job.spec.format ?? "Automatic"}</code>
          </Detail>
          <Detail label="Output" title={job.spec.outputDir}>
            {job.spec.outputDir}
          </Detail>
          {job.spec.collection && (
            <Detail label="Collection">
              {job.spec.collection.title ?? "Playlist"} ·{" "}
              {job.spec.collection.index}/{job.spec.collection.total}
            </Detail>
          )}
          {job.spec.networkOptions && (
            <Detail label="Network">
              {job.spec.networkOptions.rateLimit || "Unlimited"} ·{" "}
              {job.spec.networkOptions.retries ?? "default"} retries ·{" "}
              {job.spec.networkOptions.concurrentFragments ?? "default"}{" "}
              fragments
            </Detail>
          )}
        </dl>
      </CardContent>
    </Card>
  );
}

function Detail({
  label,
  title,
  children,
}: {
  label: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="mb-[0.15rem] text-micro font-bold tracking-[0.06em] text-muted uppercase">
        {label}
      </dt>
      <dd className="m-0 truncate text-compact" title={title}>
        {children}
      </dd>
    </div>
  );
}
