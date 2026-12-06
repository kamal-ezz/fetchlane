import { useMemo, useRef, useState } from "react";
import { enqueueJobs } from "@/stores/downloads";
import { rememberDownloadQuality, settings } from "@/stores/settings";
import { useStore } from "zustand";
import { analyzeBatchUrls } from "@/lib/batch-import";
import { errorMessage } from "@/lib/errors";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import DestinationPicker from "./DestinationPicker";
import DownloadQualityFields from "./DownloadQualityFields";
import {
  DEFAULT_OUTPUT_TEMPLATE,
  resolveDownloadQuality,
} from "./playlist-options";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const MAX_BATCH_URLS = 500;
const PREVIEW_LIMIT = 50;

interface Props {
  onClose: () => void;
  onQueued: () => void;
}

export default function BatchImportModal({ onClose, onQueued }: Props) {
  const defaults = useStore(settings);
  const [input, setInput] = useState("");
  const [quality, setQuality] = useState(defaults.downloadQuality);
  const [destination, setDestination] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { valid, duplicateCount, invalidCount } = useMemo(
    () => analyzeBatchUrls(input),
    [input],
  );
  const outputDir = destination || defaults.outputDir;
  const count = valid.length;
  const canQueue = count > 0 && count <= MAX_BATCH_URLS && !busy;

  async function queueUrls() {
    if (!canQueue) return;
    setBusy(true);
    setError(null);
    let ids: string[];
    try {
      const download = resolveDownloadQuality(quality);
      void rememberDownloadQuality(quality);
      ids = await enqueueJobs(
        valid.map((url) => ({
          ...download,
          url: url.value,
          title: url.summary,
          outputDir,
          outputTemplate: DEFAULT_OUTPUT_TEMPLATE,
          playlistItems: null,
        })),
      );
    } catch (cause) {
      setError(`Couldn’t queue this batch: ${errorMessage(cause)}`);
      return;
    } finally {
      setBusy(false);
    }
    if (ids.length) onQueued();
    onClose();
  }

  return (
    <Dialog
      open
      disablePointerDismissal={busy}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        initialFocus={textareaRef}
        className="max-h-[90vh] max-w-4xl overflow-auto"
      >
        <DialogTitle className="mb-4 text-title font-bold">
          Import URLs
        </DialogTitle>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid min-w-0 gap-2">
            <Label htmlFor="batch-urls">URLs</Label>
            <Textarea
              id="batch-urls"
              ref={textareaRef}
              className="resize-y font-mono"
              rows={8}
              value={input}
              disabled={busy}
              spellCheck={false}
              aria-describedby="batch-url-summary"
              placeholder={
                "https://example.com/video-one\nhttps://example.com/video-two"
              }
              onChange={(event) => {
                setInput(event.currentTarget.value);
                setError(null);
              }}
            />
            <p
              id="batch-url-summary"
              role="status"
              className="text-compact text-muted"
            >
              {count} valid · {duplicateCount} duplicate · {invalidCount}{" "}
              invalid
            </p>
          </div>
          <section aria-label="URL preview" className="min-w-0">
            <h3 className="mb-2 text-compact font-semibold">Preview</h3>
            {count ? (
              <ol className="max-h-52 list-inside list-decimal overflow-auto rounded-md border border-border p-2 text-compact">
                {valid.slice(0, PREVIEW_LIMIT).map((url) => (
                  <li key={url.key} className="break-all py-1">
                    {url.value}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-compact text-muted">
                Paste URLs to preview them.
              </p>
            )}
            {count > PREVIEW_LIMIT && (
              <p className="mt-2 text-compact text-muted">
                + {count - PREVIEW_LIMIT} more
              </p>
            )}
          </section>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_2fr] sm:items-end">
          <DownloadQualityFields
            value={quality}
            onChange={setQuality}
            labelSuffix="for this batch"
            disabled={busy}
          />
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor="batch-destination" className="text-mini text-muted">
              Save to
            </Label>
            <DestinationPicker
              id="batch-destination"
              ariaLabel="Folder for this batch"
              value={outputDir}
              onChange={setDestination}
              disabled={busy}
              triggerClassName="h-11"
            />
          </div>
        </div>
        {count > MAX_BATCH_URLS && (
          <p role="alert" className="mt-3 text-compact text-danger">
            A batch can contain up to {MAX_BATCH_URLS} unique URLs.
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 text-compact text-danger">
            {error}
          </p>
        )}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void queueUrls()} disabled={!canQueue}>
            {busy
              ? "Queueing…"
              : count
                ? `Queue ${count} URL${count === 1 ? "" : "s"}`
                : "Queue URLs"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
