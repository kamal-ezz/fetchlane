import { useEffect, useMemo, useRef, useState } from "react";
import { enqueueJob, presets, settings, useStore } from "@/lib/stores";
import { presetExtraArgs } from "@/lib/preset-args";
import { analyzeBatchUrls } from "@/lib/batch-import";
import { errorMessage } from "@/lib/format";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import Spinner from "@/components/ui/Spinner";
import DestinationPicker from "@/features/downloads/DestinationPicker";
import { cn } from "@/lib/cn";
import { BTN_PRIMARY } from "@/components/ui/styles";
import type { Preset } from "@/lib/types";
import Button from "@/components/ui/Button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const FOCUS =
  "focus:border-accent focus:outline-2 focus:outline-offset-1 focus:outline-[color-mix(in_srgb,var(--accent)_60%,white_40%)]";
const SELECT = cn(
  "w-full min-w-0 rounded-[9px] border border-border bg-input px-[0.85rem] py-[0.72rem] text-inherit",
  FOCUS,
);
const BUTTON =
  "rounded-lg border border-border bg-transparent px-[0.95rem] py-[0.72rem] text-inherit " +
  "transition-[background-color,border-color] duration-120 ease-out motion-reduce:transition-none " +
  "enabled:hover:bg-hover disabled:cursor-not-allowed disabled:opacity-55 " +
  "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--accent)_60%,white_40%)]";
const HORIZONTAL_PAD = "px-[1.45rem] max-[700px]:px-4";
const CONTROL_LABEL = "mb-[0.4rem] block text-[0.82rem] font-[650]";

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
  // "" follows the preset's folder, or the default when the preset has none.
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
        const id = await enqueueJob({
          url: url.value,
          format: selectedPreset.format,
          outputTemplate: selectedPreset.outputTemplate,
          outputDir,
          presetId: selectedPreset.id,
          extraArgs: presetExtraArgs(selectedPreset),
          title: url.summary,
          playlistItems: null,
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
          "max-[700px]:max-h-[94vh] max-[700px]:w-full max-[700px]:self-end max-[700px]:-mx-5 max-[700px]:-mb-5 max-[700px]:rounded-b-none max-[700px]:border-r-0 max-[700px]:border-b-0",
        )}
      >
      <header
        className={cn(
          "flex items-center justify-between gap-6 py-[1.1rem] max-[480px]:py-4",
          HORIZONTAL_PAD,
        )}
      >
        <h2 id="batch-import-title" className="m-0 text-[1.25rem] font-bold">
          Import URLs
        </h2>
        <DialogClose
          className={cn(
            BUTTON,
            "inline-grid size-10 flex-none place-items-center rounded-lg border-transparent p-0 text-[0.95rem] text-muted enabled:hover:text-inherit",
          )}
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
          HORIZONTAL_PAD,
          "max-[700px]:grid-cols-1 max-[700px]:gap-6 max-[480px]:py-4",
        )}
      >
        <section className="flex min-w-0 flex-col" aria-label="URLs">
          <Label className={CONTROL_LABEL} htmlFor="batch-url-input">
            URLs
          </Label>
          <Textarea
            className={cn(
              "min-h-[270px] w-full min-w-0 resize-y rounded-[9px] border border-border bg-input px-[0.95rem] py-[0.85rem]",
              "font-mono text-[0.82rem] leading-[1.65] text-inherit placeholder:text-muted placeholder:opacity-72",
              FOCUS,
              "max-[480px]:min-h-[180px]",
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
            className="mt-2 mb-0 text-[0.78rem] leading-[1.45] text-muted"
            aria-live="polite"
            aria-atomic="true"
          >
            {analysis.valid.length} valid · {analysis.duplicateCount} duplicate
            {analysis.duplicateCount === 1 ? "" : "s"} · {analysis.invalidCount} invalid
          </p>
        </section>

        <section
          className="flex min-h-0 min-w-0 flex-col max-[700px]:pt-0"
          aria-labelledby="batch-preview-title"
        >
          <h3 id="batch-preview-title" className={CONTROL_LABEL}>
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
                    className="font-mono text-[0.72rem] font-bold text-muted"
                    aria-hidden="true"
                  >
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span
                    className="min-w-0 overflow-hidden text-ellipsis font-mono text-[0.78rem] leading-[1.45] text-inherit [overflow-wrap:anywhere]"
                    title={url.value}
                  >
                    {url.value}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <div className="flex min-h-[270px] items-center rounded-[9px] border border-dashed border-border px-4 text-[0.82rem] leading-[1.45] text-muted">
              Valid URLs will appear here.
            </div>
          )}
          {remainingPreviewCount > 0 && (
            <p className="mt-[0.65rem] mb-0 text-[0.76rem] text-muted">
              + {remainingPreviewCount} more URL
              {remainingPreviewCount === 1 ? "" : "s"} will be queued
            </p>
          )}
        </section>
      </div>

      <section
        className={cn(
          "grid grid-cols-2 gap-5 py-4",
          HORIZONTAL_PAD,
          "max-[700px]:grid-cols-1 max-[700px]:gap-[0.85rem]",
        )}
        aria-labelledby="batch-options-title"
      >
        <div className="min-w-0">
          <Label
            id="batch-options-title"
            className={CONTROL_LABEL}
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
              <SelectTrigger id="batch-preset" className={SELECT}>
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
          <Label className={CONTROL_LABEL} htmlFor="batch-destination">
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
            "m-0 border-t border-edge-danger bg-danger/6 py-3 text-[0.82rem] leading-[1.45] text-danger",
            HORIZONTAL_PAD,
          )}
          role="alert"
        >
          {error}
        </p>
      )}

      <footer
        className={cn(
          "flex items-center justify-end gap-4 py-4",
          HORIZONTAL_PAD,
          "max-[480px]:flex-col max-[480px]:items-stretch",
        )}
      >
        <div
          className="mr-auto flex min-w-0 items-center gap-2 text-[0.78rem] leading-[1.35] text-muted"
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
        <div className="flex flex-none gap-[0.55rem] max-[480px]:grid max-[480px]:grid-cols-[1fr_1.4fr] max-[480px]:[&>button]:min-h-11">
          <Button
            className={BUTTON}
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            className={cn(BUTTON, BTN_PRIMARY, "font-[650]")}
            type="button"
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
