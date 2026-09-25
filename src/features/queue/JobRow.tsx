import { Fragment } from "react";
import QueueItem from "@/features/queue/QueueItem";
import { TableCell, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/cn";
import type { Job } from "@/lib/types";
import type { QueueReorder } from "@/app/use-queue-reorder";
import { jobSectionLabel } from "@/app/job-workspace-model";

interface JobRowProps {
  job: Job;
  draggable: boolean;
  sectionLabel: boolean;
  reorder: QueueReorder;
  onDownloadAgain?: (job: Job) => void;
}

export default function JobRow({
  job,
  draggable,
  sectionLabel,
  reorder,
  onDownloadAgain,
}: JobRowProps) {
  return (
    <Fragment>
      {sectionLabel && (
        <TableRow className="hover:!bg-transparent">
          <TableCell>
            <h3 className="sticky top-0 z-1 m-0 border-b border-border bg-[color-mix(in_srgb,var(--bg)_94%,transparent)] py-[0.55rem] text-mini tracking-[0.08em] text-muted uppercase backdrop-blur-[8px]">
              {jobSectionLabel(job)}
            </h3>
          </TableCell>
        </TableRow>
      )}
      <TableRow
        className={cn(
          "min-w-0",
          draggable && "cursor-grab hover:bg-accent/4 active:cursor-grabbing",
          reorder.draggingJobId === job.id && "opacity-45",
        )}
        draggable={draggable}
        onDragStart={(event) => {
          if (!draggable) return;
          event.dataTransfer.effectAllowed = "move";
          reorder.startDrag(job.id);
        }}
        onDragOver={(event) => {
          if (draggable && reorder.draggingJobId) event.preventDefault();
        }}
        onDrop={(event) => {
          event.preventDefault();
          if (draggable) reorder.dropOn(job.id);
        }}
        onDragEnd={reorder.endDrag}
      >
        <TableCell>
          <QueueItem
            job={job}
            onDownloadAgain={onDownloadAgain}
            onMoveUp={
              draggable && reorder.canMoveUp(job.id)
                ? () => reorder.move(job.id, -1)
                : undefined
            }
            onMoveDown={
              draggable && reorder.canMoveDown(job.id)
                ? () => reorder.move(job.id, 1)
                : undefined
            }
          />
        </TableCell>
      </TableRow>
    </Fragment>
  );
}
