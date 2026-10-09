import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  getCoreRowModel,
  getPaginationRowModel,
  useReactTable,
  type ColumnDef,
  type PaginationState,
} from "@tanstack/react-table";
import type { Job } from "@/lib/types";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";

interface JobTableProps {
  jobs: Job[];
  renderRow: (job: Job, index: number, firstOnPage: boolean) => ReactNode;
  paginationKey: string;
  serverPagination?: {
    page: number;
    total: number;
    onPageChange: (page: number) => void;
  };
}

export default function JobTable({
  jobs,
  renderRow,
  paginationKey,
  serverPagination,
}: JobTableProps) {
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 25,
  });
  const [appliedKey, setAppliedKey] = useState(paginationKey);
  if (appliedKey !== paginationKey) {
    setAppliedKey(paginationKey);
    setPagination((previous) => ({ ...previous, pageIndex: 0 }));
  }
  const columns = useMemo<ColumnDef<Job>[]>(
    () => [{ id: "download", header: "Download", cell: () => null }],
    [],
  );
  const table = useReactTable({
    data: jobs,
    columns,
    getRowId: (job) => job.id,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    manualPagination: Boolean(serverPagination),
    rowCount: serverPagination?.total,
    onPaginationChange: serverPagination
      ? (updater) => {
          const current = { pageIndex: serverPagination.page, pageSize: 25 };
          serverPagination.onPageChange(
            (typeof updater === "function" ? updater(current) : updater)
              .pageIndex,
          );
        }
      : setPagination,
    state: {
      pagination: serverPagination
        ? { pageIndex: serverPagination.page, pageSize: 25 }
        : pagination,
    },
  });
  const pageCount = table.getPageCount();
  const pageIndex = table.getState().pagination.pageIndex;

  useEffect(() => {
    if (pageIndex >= pageCount && pageCount > 0) {
      table.setPageIndex(pageCount - 1);
    }
  }, [pageCount, pageIndex, table]);

  const pages = useMemo(() => {
    if (pageCount <= 7)
      return Array.from({ length: pageCount }, (_, index) => index);
    const visible = new Set([
      0,
      pageCount - 1,
      pageIndex - 1,
      pageIndex,
      pageIndex + 1,
    ]);
    const ordered = [...visible]
      .filter((page) => page >= 0 && page < pageCount)
      .sort((a, b) => a - b);
    return ordered.flatMap((page, index) =>
      index > 0 && page - ordered[index - 1] > 1
        ? (["ellipsis", page] as const)
        : ([page] as const),
    );
  }, [pageCount, pageIndex]);

  return (
    <div className="grid gap-4">
      <Table aria-label="Downloads" className="table-fixed">
        <TableHeader className="sr-only">
          <TableRow>
            <TableHead>Download</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {table
            .getRowModel()
            .rows.map((row, position: number) =>
              renderRow(row.original, row.index, position === 0),
            )}
        </TableBody>
      </Table>
      {pageCount > 1 && (
        <Pagination>
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
              />
            </PaginationItem>
            {pages.map((page, index) =>
              page === "ellipsis" ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: gap position is stable for a page count
                <PaginationItem key={`ellipsis-${index}`}>
                  <PaginationEllipsis />
                </PaginationItem>
              ) : (
                <PaginationItem key={page}>
                  <PaginationLink
                    isActive={page === pageIndex}
                    onClick={() => table.setPageIndex(page)}
                    aria-label={`Go to page ${page + 1}`}
                  >
                    {page + 1}
                  </PaginationLink>
                </PaginationItem>
              ),
            )}
            <PaginationItem>
              <PaginationNext
                onClick={() => table.nextPage()}
                disabled={!table.getCanNextPage()}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      )}
    </div>
  );
}
