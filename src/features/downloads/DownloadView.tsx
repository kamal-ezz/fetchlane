import { lazy, Suspense } from "react";
import { Button } from "@/components/ui/button";
import UrlBar from "@/features/downloads/UrlBar";
import { downloadDraft, setDraftProbe } from "@/stores/download-draft";
import { useStore } from "@/stores/store";

const ProbeView = lazy(() => import("@/features/downloads/ProbeView"));

interface DownloadViewProps {
  activeDownloadCount: number;
  onOpenBatchImport: () => void;
  onShowDownloads: () => void;
}

export default function DownloadView({
  activeDownloadCount,
  onOpenBatchImport,
  onShowDownloads,
}: DownloadViewProps) {
  const { probe } = useStore(downloadDraft);

  return (
    <>
      <UrlBar onProbe={setDraftProbe} onBatchImport={onOpenBatchImport} />
      {probe && (
        <Suspense
          fallback={
            <div className="px-4 py-12 text-center text-muted">
              Loading media options…
            </div>
          }
        >
          <ProbeView
            key={probe.requestedUrl}
            probe={probe}
            onClear={() => setDraftProbe(null)}
          />
        </Suspense>
      )}
      {activeDownloadCount > 0 && (
        <Button
          variant="accent"
          className="mt-4 px-[0.9rem] py-2 text-compact"
          onClick={onShowDownloads}
        >
          {activeDownloadCount} active download
          {activeDownloadCount === 1 ? "" : "s"} — view downloads →
        </Button>
      )}
    </>
  );
}
