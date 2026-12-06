import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { useBulkActions } from "./use-bulk-actions";

export default function BulkActions({
  bulk,
}: {
  bulk: ReturnType<typeof useBulkActions>;
}) {
  const allSelected =
    bulk.shownCount > 0 && bulk.selectedJobs.length === bulk.shownCount;
  const someSelected = bulk.selectedJobs.length > 0 && !allSelected;
  return (
    <div
      role="group"
      className="my-2 grid gap-2"
      aria-label="Bulk download actions"
    >
      <div className="flex min-h-[34px] flex-wrap items-center gap-2">
        <label className="flex cursor-pointer items-center gap-2 pr-2 text-mini text-muted">
          <Checkbox
            checked={allSelected}
            indeterminate={someSelected}
            disabled={bulk.busy || bulk.shownCount === 0}
            onCheckedChange={(checked) =>
              checked && !someSelected ? bulk.selectAll() : bulk.clear()
            }
          />
          {bulk.selectedJobs.length
            ? `${bulk.selectedJobs.length} selected`
            : "Select all"}
        </label>
        {bulk.selectedJobs.length > 0 && (
          <>
            <Button
              size="toolbar"
              disabled={bulk.busy || !bulk.count("retry")}
              onClick={() => void bulk.run("retry")}
            >
              Retry failed ({bulk.count("retry")})
            </Button>
            <Button
              variant="outline"
              size="toolbar"
              disabled={bulk.busy || !bulk.count("cancel")}
              onClick={() => void bulk.run("cancel")}
            >
              Cancel selected ({bulk.count("cancel")})
            </Button>
            <Button
              variant="outline"
              size="toolbar"
              disabled={bulk.busy || !bulk.count("remove")}
              onClick={() => void bulk.run("remove")}
            >
              Remove selected ({bulk.count("remove")})
            </Button>
            <span className="text-mini text-muted">
              Remove affects finished history only; downloaded files are kept.
            </span>
          </>
        )}
      </div>
      {bulk.message && (
        <p role="status" className="m-0 text-mini">
          {bulk.message}
        </p>
      )}
    </div>
  );
}
