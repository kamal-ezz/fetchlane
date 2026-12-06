import { lazy, Suspense } from "react";
import UrlBar from "@/features/downloads/UrlBar";
import { downloadDraft, setDraftProbe } from "@/stores/download-draft";
import { useStore } from "zustand";

const ProbeView = lazy(() => import("@/features/downloads/ProbeView"));

interface DownloadViewProps {
  onOpenBatchImport: () => void;
}

export default function DownloadView({ onOpenBatchImport }: DownloadViewProps) {
  const { probe } = useStore(downloadDraft);

  return (
    <section aria-label="New download">
      <header className="mb-6">
        <h1 className="text-display font-semibold tracking-tight">
          New download
        </h1>
        {!probe && (
          <p className="mt-2 text-body text-muted">
            Paste a video or playlist link to get started.
          </p>
        )}
      </header>
      <UrlBar onBatchImport={onOpenBatchImport} />
      {probe && (
        <Suspense
          fallback={
            <div className="px-4 py-8 text-center text-muted">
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
    </section>
  );
}
