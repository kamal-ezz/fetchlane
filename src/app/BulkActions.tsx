import { Button } from "@/components/ui/button";
import type { useBulkActions } from "./use-bulk-actions";

export default function BulkActions({
  bulk,
}: {
  bulk: ReturnType<typeof useBulkActions>;
}) {
  return (
    <div
      role="group"
      className="my-3 grid gap-2"
      aria-label="Bulk download actions"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="subtle"
          size="toolbar"
          disabled={bulk.busy}
          onClick={bulk.selectAll}
        >
          Select shown downloads
        </Button>
        {bulk.selectedJobs.length > 0 && (
          <>
            <span className="text-mini text-muted">
              {bulk.selectedJobs.length} selected
            </span>
            <Button
              variant="subtle"
              size="toolbar"
              disabled={bulk.busy}
              onClick={bulk.clear}
            >
              Clear selection
            </Button>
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
