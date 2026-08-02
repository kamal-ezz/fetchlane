import { useState } from "react";
import type { ExtractionResult } from "@/lib/types";
import { Button } from "@/components/ui/button";
import ProbeView from "@/features/downloads/ProbeView";
import UrlBar from "@/features/downloads/UrlBar";

interface DownloadViewProps {
  activeDownloadCount: number;
  onOpenBatchImport: () => void;
  onShowQueue: () => void;
}

export default function DownloadView({
  activeDownloadCount,
  onOpenBatchImport,
  onShowQueue,
}: DownloadViewProps) {
  const [probe, setProbe] = useState<ExtractionResult | null>(null);

  return (
    <>
      <UrlBar onProbe={setProbe} onBatchImport={onOpenBatchImport} />
      {probe && (
        <ProbeView
          key={probe.requestedUrl}
          probe={probe}
          onClear={() => setProbe(null)}
        />
      )}
      {activeDownloadCount > 0 && (
        <Button
          variant="accent"
          className="mt-4 px-[0.9rem] py-2 text-compact"
          onClick={onShowQueue}
        >
          {activeDownloadCount} active download
          {activeDownloadCount === 1 ? "" : "s"} — view queue →
        </Button>
      )}
    </>
  );
}
