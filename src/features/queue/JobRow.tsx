import { Fragment } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import QueueItem from "@/features/queue/QueueItem";
import { TableCell, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/cn";
import type { Job } from "@/lib/types";
import type { QueueReorder } from "@/app/use-queue-reorder";
import { jobSectionLabel } from "@/app/job-workspace-model";

interface JobRowProps {
  job: Job;
  selected: boolean;
  selectionDisabled: boolean;
  onSelect: (checked: boolean) => void;
  draggable: boolean;
  sectionLabel: boolean;
  reorder: QueueReorder;
  onDownloadAgain?: (job: Job) => void;
}

export default function JobRow({
  job,
  selected,
  selectionDisabled,
  onSelect,
  draggable,
  sectionLabel,
  reorder,
  onDownloadAgain,
}: JobRowProps) {
  return (
    <Fragment>
      {sectionLabel && (
        <TableRow className="border-0 hover:!bg-transparent">
          <TableCell>
            <h3 className="m-0 pt-5 pb-2 text-mini font-medium text-muted">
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
          <div className="flex items-start gap-2">
            <Checkbox
              className="mt-3"
              checked={selected}
              disabled={selectionDisabled}
              onCheckedChange={onSelect}
              aria-label={`Select ${job.spec.title || job.spec.url}`}
            />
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
          </div>
        </TableCell>
      </TableRow>
    </Fragment>
  );
}
