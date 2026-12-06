import { useEffect, useMemo, type ReactNode } from "react";
import { PAGE_SIZE } from "@/app/job-workspace-model";
import type { Job } from "@/lib/types";
import { TableRow } from "@/components/ui/table";
import { PaginationLink } from "@/components/ui/pagination";

interface JobTableProps {
  jobs: Job[];
  renderRow: (job: Job, index: number) => ReactNode;
  page: number;
  total: number;
  onPageChange: (page: number) => void;
}

export default function JobTable({
  jobs,
  renderRow,
  page,
  total,
  onPageChange,
}: JobTableProps) {
  const pageCount = Math.ceil(total / PAGE_SIZE);

  useEffect(() => {
    if (page >= pageCount && pageCount > 0) {
      onPageChange(pageCount - 1);
    }
  }, [onPageChange, page, pageCount]);

  const pages = useMemo(() => {
    if (pageCount <= 7)
      return Array.from({ length: pageCount }, (_, index) => index);
    const visible = new Set([0, pageCount - 1, page - 1, page, page + 1]);
    const ordered = [...visible]
      .filter((candidate) => candidate >= 0 && candidate < pageCount)
      .sort((a, b) => a - b);
    return ordered.flatMap((candidate, index) =>
      index > 0 && candidate - ordered[index - 1] > 1
        ? (["ellipsis", candidate] as const)
        : ([candidate] as const),
    );
  }, [page, pageCount]);

  return (
    <div className="grid gap-3">
      <div
        data-slot="table-container"
        className="relative w-full overflow-auto"
      >
        <table
          data-slot="table"
          aria-label="Downloads"
          className="w-full caption-bottom text-compact table-fixed"
        >
          <thead data-slot="table-header" className="sr-only">
            <TableRow>
              <th
                data-slot="table-head"
                className="h-10 px-2 text-left align-middle text-mini font-medium text-muted"
              >
                Download
              </th>
            </TableRow>
          </thead>
          <tbody data-slot="table-body">
            {jobs.map((job, index) => renderRow(job, index))}
          </tbody>
        </table>
      </div>
      {pageCount > 1 && (
        <nav
          aria-label="Pagination"
          className="mx-auto flex w-full justify-center"
        >
          <ul className="flex flex-row items-center gap-1">
            <li>
              <PaginationLink
                className="w-auto gap-1 px-2"
                onClick={() => onPageChange(page - 1)}
                disabled={page <= 0}
              >
                <span aria-hidden="true">‹</span>Previous
              </PaginationLink>
            </li>
            {pages.map((entry, index) =>
              entry === "ellipsis" ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: gap position is stable for a page count
                <li key={`ellipsis-${index}`}>
                  <span
                    aria-hidden="true"
                    className="flex size-8 items-center justify-center text-muted"
                  >
                    …
                  </span>
                </li>
              ) : (
                <li key={entry}>
                  <PaginationLink
                    isActive={entry === page}
                    onClick={() => onPageChange(entry)}
                    aria-label={`Go to page ${entry + 1}`}
                  >
                    {entry + 1}
                  </PaginationLink>
                </li>
              ),
            )}
            <li>
              <PaginationLink
                className="w-auto gap-1 px-2"
                onClick={() => onPageChange(page + 1)}
                disabled={page >= pageCount - 1}
              >
                Next<span aria-hidden="true">›</span>
              </PaginationLink>
            </li>
          </ul>
        </nav>
      )}
    </div>
  );
}
