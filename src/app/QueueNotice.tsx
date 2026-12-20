import { useEffect } from "react";
import { useStore } from "zustand";
import { CheckCircle2, X } from "lucide-react";
import { queueNotice } from "@/stores/downloads";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export default function QueueNotice({ onView }: { onView?: () => void }) {
  const notice = useStore(queueNotice);
  useEffect(() => {
    if (!notice || notice.warning) return;
    const timer = window.setTimeout(() => queueNotice.replace(null), 8000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return (
    <Alert
      variant={notice.warning ? "warn" : "ok"}
      role="status"
      className="sticky top-0 z-10 mb-4 flex flex-wrap items-center gap-2 bg-panel shadow-sm"
    >
      <CheckCircle2 size={16} aria-hidden="true" />
      <div className="mr-auto min-w-0">
        {notice.added > 0 && (
          <>
            Queued {notice.added} download{notice.added === 1 ? "" : "s"}.{" "}
          </>
        )}
        {notice.skipped > 0 && (
          <>
            Skipped {notice.skipped} duplicate{notice.skipped === 1 ? "" : "s"}.
          </>
        )}
        {notice.warning && <p>{notice.warning}</p>}
      </div>
      {onView && notice.added > 0 && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            queueNotice.replace(null);
            onView();
          }}
        >
          View downloads
        </Button>
      )}
      <Button
        size="icon"
        variant="ghost"
        aria-label="Dismiss queue confirmation"
        onClick={() => queueNotice.replace(null)}
      >
        <X size={16} />
      </Button>
    </Alert>
  );
}
