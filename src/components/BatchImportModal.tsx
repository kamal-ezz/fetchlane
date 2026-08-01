import { useEffect, useMemo, useRef, useState } from "react";
import { enqueueJob, presets, settings, useStore } from "../lib/stores";
import { presetExtraArgs } from "../lib/preset-args";
import { analyzeBatchUrls } from "../lib/batch-import";
import { errorMessage } from "../lib/format";
import Modal from "./ui/Modal";
import Spinner from "./ui/Spinner";
import DestinationPicker from "./DestinationPicker";
import { cn } from "../lib/cn";
import { BTN_PRIMARY, EYEBROW } from "./ui/styles";
import type { Preset } from "../lib/types";
import Button from "./ui/Button";

const KICKER = cn(
  EYEBROW,
  "text-[0.7rem] font-bold leading-tight tracking-[0.12em]",
);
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
const SECTION_HEADING =
  "mb-[0.9rem] flex items-start justify-between gap-[0.8rem]";
const H3 = "mt-1 mb-0 text-base";
const ASIDE_NOTE = "flex-none pt-[0.1rem] text-[0.76rem] text-muted";
const CONTROL_LABEL = "mb-[0.4rem] block text-[0.82rem] font-[650]";
const PRESET_DETAIL =
  "mt-[0.42rem] block truncate text-[0.72rem] leading-[1.35] text-muted";
/** Valid / duplicate / invalid tallies; only the number's colour differs. */
const COUNT =
  "grid gap-[0.15rem] rounded-[9px] border border-border px-3 py-[0.7rem] " +
  "bg-[color-mix(in_srgb,var(--input-bg)_70%,var(--panel))] " +
  "[&>strong]:text-[1.2rem] [&>strong]:leading-none [&>strong]:tracking-[-0.03em] " +
  "[&>span]:text-[0.73rem] [&>span]:text-muted [&>span]:lowercase";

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
        await enqueueJob({
          url: url.value,
          format: selectedPreset.format,
          outputTemplate: selectedPreset.outputTemplate,
          outputDir,
          presetId: selectedPreset.id,
          extraArgs: presetExtraArgs(selectedPreset),
          title: url.summary,
          playlistItems: null,
        });
        successes += 1;
        setQueuedCount(successes);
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
    <Modal
      dialogRef={dialogRef}
      onClose={onClose}
      busy={busy}
      labelledBy="batch-import-title"
      describedBy="batch-import-description"
      className={cn(
        "flex max-h-[min(92vh,820px)] w-[min(940px,100%)] flex-col overflow-hidden rounded-2xl border border-border bg-panel",
        "shadow-[0_20px_70px_rgb(0_0_0/0.3),0_4px_18px_rgb(0_0_0/0.14)]",
        "max-[700px]:max-h-[94vh] max-[700px]:w-full max-[700px]:rounded-b-none max-[700px]:border-r-0 max-[700px]:border-b-0",
      )}
      backdropClassName="max-[700px]:items-end max-[700px]:p-0"
      initialFocusRef={textareaRef}
    >
      <header
        className={cn(
          "flex justify-between gap-6 border-b border-border pt-[1.35rem] pb-[1.2rem] max-[480px]:py-4",
          HORIZONTAL_PAD,
          "bg-[linear-gradient(110deg,color-mix(in_srgb,var(--accent)_7%,transparent),transparent_48%)]",
        )}
      >
        <div className="grid min-w-0 gap-[0.35rem]">
          <p className={KICKER}>Queue builder</p>
          <h2
            id="batch-import-title"
            className="m-0 text-[clamp(1.35rem,2.8vw,1.75rem)] tracking-[-0.025em]"
          >
            Import a batch
          </h2>
          <p
            id="batch-import-description"
            className="mt-[0.15rem] max-w-[590px] leading-[1.45] text-muted"
          >
            Add a clean list of links and Fetchlane will line them up without
            probing first.
          </p>
        </div>
        <Button
          className={cn(
            BUTTON,
            "inline-grid size-10 flex-none place-items-center self-start rounded-full border-transparent p-0 text-[0.95rem] text-muted enabled:hover:text-inherit",
          )}
          type="button"
          onClick={onClose}
          disabled={busy}
          aria-label="Close batch import"
        >
          ✕
        </Button>
      </header>

      <div
        className={cn(
          "grid min-h-0 grid-cols-[minmax(0,1.04fr)_minmax(270px,0.96fr)] gap-[1.3rem] overflow-auto py-5",
          HORIZONTAL_PAD,
          "max-[700px]:grid-cols-1 max-[700px]:gap-6 max-[480px]:py-4",
        )}
      >
        <section
          className="flex min-w-0 flex-col"
          aria-labelledby="batch-links-label"
        >
          <div className={SECTION_HEADING}>
            <div>
              <p className={KICKER}>01 / Links</p>
              <h3 id="batch-links-label" className={H3}>
                Paste your URLs
              </h3>
            </div>
            <span className={ASIDE_NOTE}>One per line</span>
          </div>
          <label className={CONTROL_LABEL} htmlFor="batch-url-input">
            URL list
          </label>
          <textarea
            className={cn(
              "min-h-[238px] w-full min-w-0 resize-y rounded-[9px] border border-border bg-input px-[0.95rem] py-[0.85rem]",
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
            aria-describedby="batch-url-hint batch-url-counts"
            disabled={busy}
          />
          <p
            id="batch-url-hint"
            className="mt-2 mb-0 text-[0.78rem] leading-[1.45] text-muted"
          >
            HTTP and HTTPS links only. Blank lines are ignored; repeated links
            are kept out of the queue. Each batch supports up to{" "}
            {MAX_BATCH_URLS} unique links.
          </p>

          <div
            id="batch-url-counts"
            className="mt-auto grid grid-cols-3 gap-[0.55rem] pt-[1.15rem]"
            aria-live="polite"
            aria-atomic="true"
          >
            <div className={COUNT}>
              <strong className="text-ok">{analysis.valid.length}</strong>
              <span>valid</span>
            </div>
            <div className={COUNT}>
              <strong className="text-warn">{analysis.duplicateCount}</strong>
              <span>duplicate{analysis.duplicateCount === 1 ? "" : "s"}</span>
            </div>
            <div className={COUNT}>
              <strong className="text-danger">{analysis.invalidCount}</strong>
              <span>invalid</span>
            </div>
          </div>
        </section>

        <section
          className="flex min-h-0 min-w-0 flex-col border-l border-border pl-[1.3rem] max-[700px]:border-t max-[700px]:border-l-0 max-[700px]:pt-5 max-[700px]:pr-0 max-[700px]:pb-0 max-[700px]:pl-0"
          aria-labelledby="batch-preview-title"
        >
          <div className={SECTION_HEADING}>
            <div>
              <p className={KICKER}>02 / Preview</p>
              <h3 id="batch-preview-title" className={H3}>
                Ready to queue
              </h3>
            </div>
            <span className={ASIDE_NOTE}>
              {analysis.valid.length === 0
                ? "Nothing yet"
                : `${analysis.valid.length} unique`}
            </span>
          </div>
          {previewUrls.length > 0 ? (
            <ol
              className="m-0 max-h-[305px] min-h-[238px] list-none overflow-auto py-[0.2rem] pr-1 pl-0 max-[700px]:min-h-[150px]"
              aria-label="Valid URL preview"
            >
              {previewUrls.map((url, index) => (
                <li
                  key={url.key}
                  className="grid min-w-0 grid-cols-[2.2rem_minmax(0,1fr)] items-start gap-[0.65rem] border-b border-border/75 py-[0.62rem] last:border-b-0"
                >
                  <span
                    className="inline-flex items-center gap-[0.35rem] font-mono text-[0.72rem] font-bold text-accent after:block after:h-px after:w-[0.28rem] after:bg-accent/60 after:content-['']"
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
            <div className="flex min-h-[238px] flex-col justify-center gap-[0.45rem] rounded-[10px] border border-dashed border-border p-5 leading-[1.45] text-muted max-[700px]:min-h-[150px]">
              <span
                className="inline-grid size-8 place-items-center rounded-lg bg-accent/12 text-xl text-accent"
                aria-hidden="true"
              >
                ↳
              </span>
              <strong className="text-[0.9rem] text-inherit">
                Your queue will take shape here
              </strong>
              <span>Paste one URL per line to see a numbered preview.</span>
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
          "grid grid-cols-[minmax(0,1fr)_minmax(230px,0.86fr)] items-center gap-6 border-t border-border py-[1.05rem]",
          HORIZONTAL_PAD,
          "bg-hover/35 max-[700px]:grid-cols-1 max-[700px]:gap-[0.85rem]",
        )}
        aria-labelledby="batch-options-title"
      >
        <div className="grid gap-1">
          <p className={KICKER}>03 / Recipe</p>
          <h3 id="batch-options-title" className={H3}>
            Choose a preset
          </h3>
          <p className="mt-[0.15rem] mb-0 text-[0.79rem] leading-[1.4] text-muted">
            Every link gets the same format, output folder, and extras.
          </p>
        </div>
        <div className="min-w-0">
          <label className={CONTROL_LABEL} htmlFor="batch-preset">
            Download preset
          </label>
          {selectedPreset ? (
            <select
              className={SELECT}
              id="batch-preset"
              value={selectedPreset.id}
              onChange={(event) =>
                setSelectedPresetId(event.currentTarget.value)
              }
              disabled={busy}
              aria-describedby="batch-preset-detail"
            >
              {$presets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
            </select>
          ) : (
            <div className="rounded-[9px] border border-border px-[0.85rem] py-[0.72rem] text-muted">
              No presets available
            </div>
          )}
          <span id="batch-preset-detail" className={PRESET_DETAIL}>
            {selectedPreset
              ? "Format, naming, and extras come from this preset."
              : "Add a preset in Settings before importing."}
          </span>
        </div>
        <div className="min-w-0">
          <label className={CONTROL_LABEL} htmlFor="batch-destination">
            Save to
          </label>
          <DestinationPicker
            id="batch-destination"
            value={outputDir}
            onChange={setOutputDirOverride}
            disabled={busy}
            ariaLabel="Folder for this batch"
            className="[&>select]:rounded-[9px] [&>select]:px-[0.85rem] [&>select]:py-[0.72rem]"
          />
          <span className={PRESET_DETAIL} title={outputDir}>
            {outputDir ? `Saving to ${outputDir}` : "Choose an output folder."}
          </span>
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
          "flex items-center justify-between gap-4 border-t border-border py-4",
          HORIZONTAL_PAD,
          "max-[480px]:flex-col max-[480px]:items-stretch",
        )}
      >
        <div
          className="flex min-w-0 items-center gap-2 text-[0.78rem] leading-[1.35] text-muted"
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
          ) : (
            <span>No URLs are added until you queue this batch.</span>
          )}
        </div>
        <div className="flex flex-none gap-[0.55rem] max-[480px]:grid max-[480px]:grid-cols-[1fr_1.4fr] max-[480px]:[&>button]:min-h-11">
          <Button
            className={BUTTON}
            type="button"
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
    </Modal>
  );
}
