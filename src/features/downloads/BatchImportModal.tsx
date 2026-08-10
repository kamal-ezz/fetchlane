import { useEffect, useMemo, useRef, useState } from "react";
import { enqueueJob } from "@/stores/downloads";
import { presets } from "@/stores/presets";
import { settings } from "@/stores/settings";
import { useStore } from "@/stores/store";
import { presetExtraArgs } from "@/lib/preset-args";
import { analyzeBatchUrls } from "@/lib/batch-import";
import { errorMessage } from "@/lib/errors";
import { api } from "@/lib/api";
import { nativeDownloadSource } from "@/features/downloads/native-source";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import Spinner from "@/components/ui/Spinner";
import DestinationPicker from "@/features/downloads/DestinationPicker";
import { cn } from "@/lib/cn";
import type { Preset } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
interface Props {
  onClose: () => void;
  onQueued: (count: number) => void;
}
const MAX_BATCH_URLS = 500;
export default function BatchImportModal({ onClose, onQueued }: Props) {
  const $presets = useStore(presets);
  const $settings = useStore(settings);
  const [input, setInput] = useState("");
  const [selectedPresetId, setSelectedPresetId] = useState(
    () => $presets[0]?.id ?? "",
  );
  const [outputDirOverride, setOutputDirOverride] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [queuedCount, setQueuedCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const analysis = useMemo(() => analyzeBatchUrls(input), [input]);
  const selectedPreset: Preset | undefined = $presets.find(
    (preset) => preset.id === selectedPresetId,
  );
  const outputDir =
    outputDirOverride || selectedPreset?.outputDir || $settings.outputDir;
  useEffect(() => {
    if ($presets.length === 0) {
      if (selectedPresetId) setSelectedPresetId("");
      return;
    }
    if (!$presets.some((preset) => preset.id === selectedPresetId)) {
      setSelectedPresetId($presets[0].id);
    }
  }, [$presets, selectedPresetId]);
  async function queueUrls() {
    if (busy || !selectedPreset || analysis.valid.length === 0) return;
    if (analysis.valid.length > MAX_BATCH_URLS) {
      setError(`A batch can contain up to ${MAX_BATCH_URLS} unique URLs.`);
      return;
    }
    setBusy(true);
    setError(null);
    setQueuedCount(0);
    setActiveIndex(0);
    let successes = 0;
    let failure: string | null = null;
    for (let index = 0; index < analysis.valid.length; index += 1) {
      const url = analysis.valid[index];
      setActiveIndex(index + 1);
      try {
        const extraction = await api.probeUrl(url.value);
        const source = nativeDownloadSource(extraction);
        if (extraction.backend !== "ytdlp" && !source) {
          throw new Error(
            "This URL must be opened in the download view before it can be queued.",
          );
        }
        const native = extraction.backend !== "ytdlp" && source;
        const id = await enqueueJob({
          url: native ? source.url : url.value,
          format: native ? null : selectedPreset.format,
          outputTemplate: selectedPreset.outputTemplate,
          outputDir,
          presetId: native ? null : selectedPreset.id,
          extraArgs: native ? [] : presetExtraArgs(selectedPreset),
          title: extraction.probe?.title ?? url.summary,
          playlistItems: null,
          downloadEngine: native ? source.kind : "ytdlp",
          requestContext: native ? source.requestContext : undefined,
        });
        if (id) {
          successes += 1;
          setQueuedCount(successes);
        }
      } catch (queueError) {
        failure = `Couldn’t queue ${url.summary}: ${errorMessage(queueError)}`;
        break;
      }
    }
    setBusy(false);
    if (successes > 0) onQueued(successes);
    if (failure) {
      setError(
        `${failure} Queueing stopped after ${successes} of ${analysis.valid.length} URLs.`,
      );
      return;
    }
    onClose();
  }
  const previewUrls = analysis.valid.slice(0, 50);
  const remainingPreviewCount = analysis.valid.length - previewUrls.length;
  const queueLabel = busy
    ? `Queueing ${activeIndex} of ${analysis.valid.length}…`
    : analysis.valid.length > MAX_BATCH_URLS
      ? `Maximum ${MAX_BATCH_URLS} URLs`
      : analysis.valid.length > 0
        ? `Queue ${analysis.valid.length} URL${analysis.valid.length === 1 ? "" : "s"}`
        : "Queue URLs";
  return (
    <Dialog
      open
      disablePointerDismissal={busy}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        ref={dialogRef}
        showCloseButton={false}
        aria-labelledby="batch-import-title"
        initialFocus={textareaRef}
        className={cn(
          "flex max-h-[min(90vh,740px)] w-[min(960px,calc(100vw-40px))] !max-w-none flex-col overflow-hidden rounded-xl border border-border !bg-panel !p-0",
          "shadow-[0_20px_70px_rgb(0_0_0/0.3),0_4px_18px_rgb(0_0_0/0.14)]",
          "max-panel:max-h-[94vh] max-panel:w-full max-panel:self-end max-panel:-mx-5 max-panel:-mb-5 max-panel:rounded-b-none max-panel:border-r-0 max-panel:border-b-0",
        )}
      >
        <header
          className={cn(
            "flex items-center justify-between gap-6 py-[1.1rem] max-xs:py-4",
            "px-[1.45rem] max-panel:px-4",
          )}
        >
          <h2 id="batch-import-title" className="m-0 text-title font-bold">
            Import URLs
          </h2>
          <DialogClose
            render={
              <Button
                variant="subtle"
                size="icon"
                className="size-10 flex-none text-lead"
              />
            }
            type="button"
            disabled={busy}
            aria-label="Close batch import"
          >
            ✕
          </DialogClose>
        </header>

        <div
          className={cn(
            "grid min-h-0 grid-cols-[minmax(0,1fr)_minmax(230px,0.8fr)] gap-5 overflow-auto py-1",
            "px-[1.45rem] max-panel:px-4",
            "max-panel:grid-cols-1 max-panel:gap-6 max-xs:py-4",
          )}
        >
          <section className="flex min-w-0 flex-col" aria-label="URLs">
            <Label
              className="mb-[0.4rem] block text-compact font-semibold"
              htmlFor="batch-url-input"
            >
              URLs
            </Label>
            <Textarea
              className={cn(
                "min-h-[270px] min-w-0 resize-y px-[0.95rem] py-[0.85rem]",
                "font-mono leading-[1.65] placeholder:opacity-72",
                "max-xs:min-h-[180px]",
              )}
              ref={textareaRef}
              id="batch-url-input"
              value={input}
              onChange={(event) => {
                setInput(event.currentTarget.value);
                setError(null);
              }}
              placeholder={
                "https://example.com/video-one\nhttps://example.com/video-two"
              }
              spellCheck={false}
              rows={10}
              aria-describedby="batch-url-summary"
              disabled={busy}
            />

            <p
              id="batch-url-summary"
              className="mt-2 mb-0 text-compact leading-[1.45] text-muted"
              aria-live="polite"
              aria-atomic="true"
            >
              {analysis.valid.length} valid · {analysis.duplicateCount}{" "}
              duplicate
              {analysis.duplicateCount === 1 ? "" : "s"} ·{" "}
              {analysis.invalidCount} invalid
            </p>
          </section>

          <section
            className="flex min-h-0 min-w-0 flex-col max-panel:pt-0"
            aria-labelledby="batch-preview-title"
          >
            <h3
              id="batch-preview-title"
              className="mb-[0.4rem] block text-compact font-semibold"
            >
              Preview
            </h3>
            {previewUrls.length > 0 ? (
              <ol
                className="m-0 min-h-[270px] list-none overflow-auto rounded-[9px] border border-border px-3 py-[0.2rem]"
                aria-label="Valid URL preview"
              >
                {previewUrls.map((url, index) => (
                  <li
                    key={url.key}
                    className="grid min-w-0 grid-cols-[1.7rem_minmax(0,1fr)] items-start gap-[0.45rem] border-b border-border/75 py-[0.62rem] last:border-b-0"
                  >
                    <span
                      className="font-mono text-mini font-bold text-muted"
                      aria-hidden="true"
                    >
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span
                      className="min-w-0 overflow-hidden text-ellipsis font-mono text-compact leading-[1.45] text-inherit [overflow-wrap:anywhere]"
                      title={url.value}
                    >
                      {url.value}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="flex min-h-[270px] items-center rounded-[9px] border border-dashed border-border px-4 text-compact leading-[1.45] text-muted">
                Valid URLs will appear here.
              </div>
            )}
            {remainingPreviewCount > 0 && (
              <p className="mt-[0.65rem] mb-0 text-mini text-muted">
                + {remainingPreviewCount} more URL
                {remainingPreviewCount === 1 ? "" : "s"} will be queued
              </p>
            )}
          </section>
        </div>

        <section
          className={cn(
            "grid grid-cols-2 gap-5 py-4",
            "px-[1.45rem] max-panel:px-4",
            "max-panel:grid-cols-1 max-panel:gap-[0.85rem]",
          )}
          aria-labelledby="batch-options-title"
        >
          <div className="min-w-0">
            <Label
              id="batch-options-title"
              className="mb-[0.4rem] block text-compact font-semibold"
              htmlFor="batch-preset"
            >
              Download preset
            </Label>
            {selectedPreset ? (
              <Select
                value={selectedPreset.id}
                onValueChange={(value) => setSelectedPresetId(value ?? "")}
                disabled={busy}
              >
                <SelectTrigger
                  id="batch-preset"
                  className="w-full min-w-0 rounded-[9px] border border-border bg-input px-[0.85rem] py-[0.72rem] text-inherit focus:border-accent focus:ring-2 focus:ring-focus-ring"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {$presets.map((preset) => (
                    <SelectItem key={preset.id} value={preset.id}>
                      {preset.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="rounded-[9px] border border-border px-[0.85rem] py-[0.72rem] text-muted">
                No presets available
              </div>
            )}
          </div>
          <div className="min-w-0">
            <Label
              className="mb-[0.4rem] block text-compact font-semibold"
              htmlFor="batch-destination"
            >
              Save to
            </Label>
            <DestinationPicker
              id="batch-destination"
              value={outputDir}
              onChange={setOutputDirOverride}
              disabled={busy}
              ariaLabel="Folder for this batch"
              triggerClassName="rounded-[9px] px-[0.85rem] py-[0.72rem]"
            />
          </div>
        </section>

        {error && (
          <p
            className={cn(
              "m-0 border-t border-edge-danger bg-danger/6 py-3 text-compact leading-[1.45] text-danger",
              "px-[1.45rem] max-panel:px-4",
            )}
            role="alert"
          >
            {error}
          </p>
        )}

        <footer
          className={cn(
            "flex items-center justify-end gap-4 py-4",
            "px-[1.45rem] max-panel:px-4",
            "max-xs:flex-col max-xs:items-stretch",
          )}
        >
          <div
            className="mr-auto flex min-w-0 items-center gap-2 text-compact leading-[1.35] text-muted"
            aria-live="polite"
          >
            {busy ? (
              <>
                <Spinner />
                <span>Adding links sequentially…</span>
              </>
            ) : queuedCount > 0 ? (
              <span>
                {queuedCount} URL{queuedCount === 1 ? "" : "s"} added before the
                error.
              </span>
            ) : null}
          </div>
          <div className="flex flex-none gap-[0.55rem] max-xs:grid max-xs:grid-cols-[1fr_1.4fr]">
            <Button
              className="max-xs:w-full"
              type="button"
              variant="outline"
              size="cta"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              className="max-xs:w-full"
              type="button"
              size="cta"
              onClick={() => void queueUrls()}
              disabled={
                busy ||
                !selectedPreset ||
                analysis.valid.length === 0 ||
                analysis.valid.length > MAX_BATCH_URLS
              }
            >
              {queueLabel}
            </Button>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
