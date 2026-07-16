import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { enqueueJob, presets, settings, useStore } from "../lib/stores";
import { presetExtraArgs } from "../lib/preset-args";
import { analyzeBatchUrls } from "../lib/batch-import";
import { useDialogFocus } from "../lib/use-dialog-focus";
import type { Preset } from "../lib/types";
import "./BatchImportModal.css";

interface Props {
  onClose: () => void;
  onQueued: (count: number) => void;
}

const MAX_BATCH_URLS = 500;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function BatchImportModal({ onClose, onQueued }: Props) {
  const $presets = useStore(presets);
  const $settings = useStore(settings);
  const [input, setInput] = useState("");
  const [selectedPresetId, setSelectedPresetId] = useState(
    () => $presets[0]?.id ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [queuedCount, setQueuedCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogRef, textareaRef);

  const analysis = useMemo(() => analyzeBatchUrls(input), [input]);
  const selectedPreset: Preset | undefined = $presets.find(
    (preset) => preset.id === selectedPresetId,
  );

  useEffect(() => {
    if ($presets.length === 0) {
      if (selectedPresetId) setSelectedPresetId("");
      return;
    }
    if (!$presets.some((preset) => preset.id === selectedPresetId)) {
      setSelectedPresetId($presets[0].id);
    }
  }, [$presets, selectedPresetId]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  function closeFromBackdrop(event: MouseEvent<HTMLDivElement>) {
    if (!busy && event.target === event.currentTarget) onClose();
  }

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
          outputDir: selectedPreset.outputDir ?? $settings.outputDir,
          presetId: selectedPreset.id,
          extraArgs: presetExtraArgs(selectedPreset),
          title: url.summary,
          playlistItems: null,
        });
        successes += 1;
        setQueuedCount(successes);
      } catch (queueError) {
        failure = `Couldn’t queue ${url.summary}: ${errorText(queueError)}`;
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
    <div
      className="batch-import-backdrop"
      onClick={closeFromBackdrop}
      role="presentation"
    >
      <div
        ref={dialogRef}
        className="batch-import-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="batch-import-title"
        aria-describedby="batch-import-description"
        tabIndex={-1}
      >
        <header className="batch-import-header">
          <div className="batch-import-heading">
            <p className="batch-import-eyebrow">Queue builder</p>
            <h2 id="batch-import-title">Import a batch</h2>
            <p id="batch-import-description">
              Add a clean list of links and Fetchlane will line them up without
              probing first.
            </p>
          </div>
          <button
            className="batch-import-close"
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close batch import"
          >
            ✕
          </button>
        </header>

        <div className="batch-import-body">
          <section className="batch-import-editor" aria-labelledby="batch-links-label">
            <div className="batch-import-section-heading">
              <div>
                <p className="batch-import-kicker">01 / Links</p>
                <h3 id="batch-links-label">Paste your URLs</h3>
              </div>
              <span className="batch-import-format">One per line</span>
            </div>
            <label className="batch-import-input-label" htmlFor="batch-url-input">
              URL list
            </label>
            <textarea
              ref={textareaRef}
              id="batch-url-input"
              value={input}
              onChange={(event) => {
                setInput(event.currentTarget.value);
                setError(null);
              }}
              placeholder={"https://example.com/video-one\nhttps://example.com/video-two"}
              spellCheck={false}
              rows={10}
              aria-describedby="batch-url-hint batch-url-counts"
              disabled={busy}
            />
            <p id="batch-url-hint" className="batch-import-hint">
              HTTP and HTTPS links only. Blank lines are ignored; repeated links
              are kept out of the queue. Each batch supports up to {MAX_BATCH_URLS} unique links.
            </p>

            <div
              id="batch-url-counts"
              className="batch-import-counts"
              aria-live="polite"
              aria-atomic="true"
            >
              <div className="batch-import-count valid">
                <strong>{analysis.valid.length}</strong>
                <span>valid</span>
              </div>
              <div className="batch-import-count duplicate">
                <strong>{analysis.duplicateCount}</strong>
                <span>duplicate{analysis.duplicateCount === 1 ? "" : "s"}</span>
              </div>
              <div className="batch-import-count invalid">
                <strong>{analysis.invalidCount}</strong>
                <span>invalid</span>
              </div>
            </div>
          </section>

          <section className="batch-import-preview" aria-labelledby="batch-preview-title">
            <div className="batch-import-section-heading">
              <div>
                <p className="batch-import-kicker">02 / Preview</p>
                <h3 id="batch-preview-title">Ready to queue</h3>
              </div>
              <span className="batch-import-preview-total">
                {analysis.valid.length === 0
                  ? "Nothing yet"
                  : `${analysis.valid.length} unique`}
              </span>
            </div>
            {previewUrls.length > 0 ? (
              <ol className="batch-import-url-list" aria-label="Valid URL preview">
                {previewUrls.map((url) => (
                  <li key={url.key}>
                    <span className="batch-import-index" aria-hidden="true" />
                    <span className="batch-import-url" title={url.value}>
                      {url.value}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="batch-import-empty-preview">
                <span className="batch-import-empty-mark" aria-hidden="true">
                  ↳
                </span>
                <strong>Your queue will take shape here</strong>
                <span>Paste one URL per line to see a numbered preview.</span>
              </div>
            )}
            {remainingPreviewCount > 0 && (
              <p className="batch-import-more">
                + {remainingPreviewCount} more URL
                {remainingPreviewCount === 1 ? "" : "s"} will be queued
              </p>
            )}
          </section>
        </div>

        <section className="batch-import-options" aria-labelledby="batch-options-title">
          <div className="batch-import-option-copy">
            <p className="batch-import-kicker">03 / Recipe</p>
            <h3 id="batch-options-title">Choose a preset</h3>
            <p>Every link gets the same format, output folder, and extras.</p>
          </div>
          <div className="batch-import-preset-control">
            <label htmlFor="batch-preset">Download preset</label>
            {selectedPreset ? (
              <select
                id="batch-preset"
                value={selectedPreset.id}
                onChange={(event) => setSelectedPresetId(event.currentTarget.value)}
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
              <div className="batch-import-no-presets">No presets available</div>
            )}
            <span id="batch-preset-detail" className="batch-import-preset-detail">
              {selectedPreset
                ? selectedPreset.outputDir ?? $settings.outputDir
                  ? `Saving to ${selectedPreset.outputDir ?? $settings.outputDir}`
                  : "Uses the configured output folder"
                : "Add a preset in Settings before importing."}
            </span>
          </div>
        </section>

        {error && (
          <p className="batch-import-error" role="alert">
            {error}
          </p>
        )}

        <footer className="batch-import-footer">
          <div className="batch-import-status" aria-live="polite">
            {busy ? (
              <>
                <span className="batch-import-spinner" aria-hidden="true" />
                <span>Adding links sequentially…</span>
              </>
            ) : queuedCount > 0 ? (
              <span>{queuedCount} URL{queuedCount === 1 ? "" : "s"} added before the error.</span>
            ) : (
              <span>No URLs are added until you queue this batch.</span>
            )}
          </div>
          <div className="batch-import-actions">
            <button type="button" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button
              className="batch-import-primary"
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
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
