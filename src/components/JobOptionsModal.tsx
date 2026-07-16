import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from "react";
import { api } from "../lib/api";
import { useDialogFocus } from "../lib/use-dialog-focus";
import { enqueueJob, presets, settings, useStore } from "../lib/stores";
import { presetExtraArgs } from "../lib/preset-args";
import type { Job, JobSpec } from "../lib/types";
import "./JobOptionsModal.css";

interface Props {
  job: Job;
  onClose: () => void;
  onQueued: (id: string) => void;
}

type BusyState = "browsing" | "queueing" | null;
type FieldErrors = Partial<
  Record<"url" | "outputDir" | "retries" | "concurrentFragments", string>
>;

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

function looksAbsolute(value: string): boolean {
  return /^(?:[a-zA-Z]:[\\/]|[\\/]{1,2})/.test(value);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseOptionalInteger(
  value: string,
  min: number,
  max: number,
): number | undefined {
  if (!value.trim()) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return undefined;
  }
  return parsed;
}

export default function JobOptionsModal({ job, onClose, onQueued }: Props) {
  const defaults = settings.getSnapshot();
  const availablePresets = useStore(presets);
  const initialNetwork = job.spec.networkOptions;
  const [selectedPresetId, setSelectedPresetId] = useState(
    job.spec.presetId ?? "",
  );
  const [url, setUrl] = useState(job.spec.url);
  const [format, setFormat] = useState(job.spec.format ?? "");
  const [outputDir, setOutputDir] = useState(job.spec.outputDir);
  const [outputTemplate, setOutputTemplate] = useState(
    job.spec.outputTemplate ?? "",
  );
  const [extraArgs, setExtraArgs] = useState(job.spec.extraArgs.join("\n"));
  const [rateLimit, setRateLimit] = useState(
    initialNetwork?.rateLimit ?? defaults.rateLimit,
  );
  const [retries, setRetries] = useState(
    String(initialNetwork?.retries ?? defaults.retries),
  );
  const [concurrentFragments, setConcurrentFragments] = useState(
    String(
      initialNetwork?.concurrentFragments ?? defaults.concurrentFragments,
    ),
  );
  const [proxy, setProxy] = useState(
    initialNetwork?.proxy ?? defaults.proxy,
  );
  const [busy, setBusy] = useState<BusyState>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  useDialogFocus(dialogRef, urlRef);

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

  function applyPreset(presetId: string) {
    setSelectedPresetId(presetId);
    const preset = availablePresets.find((candidate) => candidate.id === presetId);
    if (!preset) return;
    setFormat(preset.format);
    setOutputTemplate(preset.outputTemplate ?? "");
    if (preset.outputDir) setOutputDir(preset.outputDir);
    setExtraArgs(presetExtraArgs(preset).join("\n"));
  }

  function clearFieldError(field: keyof FieldErrors) {
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
    setError(null);
  }

  function validate(): FieldErrors {
    const next: FieldErrors = {};
    if (!isHttpUrl(url.trim())) {
      next.url = "Enter a complete HTTP or HTTPS URL.";
    }
    if (!outputDir.trim()) {
      next.outputDir = "Choose an output folder.";
    } else if (!looksAbsolute(outputDir.trim())) {
      next.outputDir = "Use an absolute folder path.";
    }
    if (
      retries.trim() &&
      parseOptionalInteger(retries, 0, 100) === undefined
    ) {
      next.retries = "Use a whole number from 0 to 100.";
    }
    if (
      concurrentFragments.trim() &&
      parseOptionalInteger(concurrentFragments, 1, 16) === undefined
    ) {
      next.concurrentFragments = "Use a whole number from 1 to 16.";
    }
    return next;
  }

  async function browseForOutputDir() {
    if (busy) return;
    setBusy("browsing");
    setError(null);
    try {
      const result = (await api.showOpenDialog({
        properties: ["openDirectory"],
        defaultPath: outputDir.trim() || undefined,
      })) as { canceled: boolean; filePaths: string[] };
      if (!result.canceled && result.filePaths.length > 0) {
        setOutputDir(result.filePaths[0]);
        clearFieldError("outputDir");
      }
    } catch (browseError) {
      setError(`Couldn’t open the folder picker: ${errorText(browseError)}`);
    } finally {
      setBusy(null);
    }
  }

  async function queueAgain(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const validationErrors = validate();
    setFieldErrors(validationErrors);
    setError(null);
    if (Object.keys(validationErrors).length > 0) {
      const firstInvalid = dialogRef.current?.querySelector<HTMLElement>(
        '[aria-invalid="true"]',
      );
      window.setTimeout(() => firstInvalid?.focus(), 0);
      return;
    }

    const parsedRetries = parseOptionalInteger(retries, 0, 100);
    const parsedFragments = parseOptionalInteger(concurrentFragments, 1, 16);
    const clonedSpec: JobSpec = {
      ...job.spec,
      url: url.trim(),
      format: format.trim() || null,
      outputDir: outputDir.trim(),
      outputTemplate: outputTemplate.trim() || null,
      presetId: selectedPresetId || null,
      extraArgs: extraArgs
        .split(/\r?\n/)
        .map((argument) => argument.trim())
        .filter(Boolean),
      networkOptions: {
        rateLimit: rateLimit.trim(),
        ...(parsedRetries === undefined ? {} : { retries: parsedRetries }),
        ...(parsedFragments === undefined
          ? {}
          : { concurrentFragments: parsedFragments }),
        proxy: proxy.trim(),
      },
      collection: job.spec.collection
        ? { ...job.spec.collection }
        : job.spec.collection,
    };

    setBusy("queueing");
    try {
      const id = await enqueueJob(clonedSpec);
      onQueued(id);
      onClose();
    } catch (queueError) {
      setError(`Couldn’t queue this download: ${errorText(queueError)}`);
      setBusy(null);
    }
  }

  const collection = job.spec.collection;
  const busyLabel =
    busy === "queueing"
      ? "Adding to queue…"
      : busy === "browsing"
        ? "Opening folder picker…"
        : null;

  return (
    <div
      className="job-options-backdrop"
      onClick={closeFromBackdrop}
      role="presentation"
    >
      <div
        ref={dialogRef}
        className="job-options-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="job-options-title"
        aria-describedby="job-options-description"
        aria-busy={Boolean(busy)}
        tabIndex={-1}
      >
        <header className="job-options-header">
          <div className="job-options-heading">
            <p className="job-options-eyebrow">New queue entry</p>
            <h2 id="job-options-title">Download again with options</h2>
            <p id="job-options-description">
              Start from this job’s recipe, then tune this copy without changing
              the original.
            </p>
          </div>
          <button
            className="job-options-close"
            type="button"
            onClick={onClose}
            disabled={Boolean(busy)}
            aria-label="Close download options"
          >
            ✕
          </button>
        </header>

        <form onSubmit={(event) => void queueAgain(event)} noValidate>
          <div className="job-options-scroll">
            {collection && (
              <aside
                className="job-options-collection"
                aria-label="Collection context"
              >
                <div className="job-options-collection-mark" aria-hidden="true">
                  {String(collection.index).padStart(2, "0")}
                </div>
                <div className="job-options-collection-copy">
                  <span>From collection</span>
                  <strong dir="auto">{collection.title || "Untitled collection"}</strong>
                  <span
                    className="job-options-collection-source"
                    title={collection.sourceUrl}
                  >
                    {collection.sourceUrl}
                  </span>
                </div>
                <span className="job-options-collection-position">
                  Item {collection.index} of {collection.total}
                </span>
              </aside>
            )}

            <div className="job-options-layout">
              <section
                className="job-options-recipe"
                aria-labelledby="job-options-recipe-title"
              >
                <div className="job-options-section-heading">
                  <div>
                    <p className="job-options-kicker">Download recipe</p>
                    <h3 id="job-options-recipe-title">Source and output</h3>
                  </div>
                  <span>Cloned from <bdi>{job.spec.title || "the original job"}</bdi></span>
                </div>

                <div className="job-options-fields">
                  <label className="job-options-field job-options-span-2">
                    <span>URL</span>
                    <input
                      ref={urlRef}
                      type="url"
                      value={url}
                      onChange={(event) => {
                        setUrl(event.currentTarget.value);
                        clearFieldError("url");
                      }}
                      disabled={Boolean(busy)}
                      required
                      spellCheck={false}
                      aria-invalid={Boolean(fieldErrors.url)}
                      aria-describedby={fieldErrors.url ? "job-options-url-error" : undefined}
                    />
                    {fieldErrors.url && (
                      <small id="job-options-url-error" className="job-options-field-error">
                        {fieldErrors.url}
                      </small>
                    )}
                  </label>

                  <label className="job-options-field">
                    <span>Preset</span>
                    <select
                      value={selectedPresetId}
                      onChange={(event) => applyPreset(event.currentTarget.value)}
                      disabled={Boolean(busy)}
                    >
                      <option value="">Custom recipe</option>
                      {availablePresets.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.name}
                        </option>
                      ))}
                    </select>
                    <small>Applying a preset updates format, naming, and processing flags.</small>
                  </label>

                  <label className="job-options-field">
                    <span>Format selector</span>
                    <input
                      type="text"
                      value={format}
                      onChange={(event) => setFormat(event.currentTarget.value)}
                      disabled={Boolean(busy)}
                      placeholder="Use yt-dlp’s best format"
                      spellCheck={false}
                    />
                    <small>Passed to yt-dlp as the format selection.</small>
                  </label>

                  <label className="job-options-field">
                    <span>Output template</span>
                    <input
                      type="text"
                      value={outputTemplate}
                      onChange={(event) =>
                        setOutputTemplate(event.currentTarget.value)
                      }
                      disabled={Boolean(busy)}
                      placeholder="%(title)s [%(id)s].%(ext)s"
                      spellCheck={false}
                    />
                    <small>Leave blank to use yt-dlp’s default name.</small>
                  </label>

                  <label className="job-options-field job-options-span-2">
                    <span>Output directory</span>
                    <div className="job-options-path-row">
                      <input
                        type="text"
                        value={outputDir}
                        onChange={(event) => {
                          setOutputDir(event.currentTarget.value);
                          clearFieldError("outputDir");
                        }}
                        disabled={Boolean(busy)}
                        required
                        spellCheck={false}
                        aria-invalid={Boolean(fieldErrors.outputDir)}
                        aria-describedby={
                          fieldErrors.outputDir
                            ? "job-options-output-error"
                            : "job-options-output-hint"
                        }
                      />
                      <button
                        type="button"
                        onClick={() => void browseForOutputDir()}
                        disabled={Boolean(busy)}
                      >
                        Browse…
                      </button>
                    </div>
                    {fieldErrors.outputDir ? (
                      <small
                        id="job-options-output-error"
                        className="job-options-field-error"
                      >
                        {fieldErrors.outputDir}
                      </small>
                    ) : (
                      <small id="job-options-output-hint">
                        Use an absolute macOS, Linux, or Windows folder path.
                      </small>
                    )}
                  </label>

                  <label className="job-options-field job-options-span-2">
                    <span>Extra arguments</span>
                    <textarea
                      value={extraArgs}
                      onChange={(event) => setExtraArgs(event.currentTarget.value)}
                      disabled={Boolean(busy)}
                      rows={4}
                      placeholder={"--merge-output-format\nmp4"}
                      spellCheck={false}
                    />
                    <small>
                      One argument per line. Values containing spaces stay together.
                    </small>
                  </label>
                </div>
              </section>

              <section
                className="job-options-network"
                aria-labelledby="job-options-network-title"
              >
                <div className="job-options-network-heading">
                  <p className="job-options-kicker">Per-job controls</p>
                  <h3 id="job-options-network-title">Network</h3>
                  <p>These values travel with this queue entry only.</p>
                </div>

                <div className="job-options-network-fields">
                  <label className="job-options-field">
                    <span>Rate limit</span>
                    <input
                      type="text"
                      value={rateLimit}
                      onChange={(event) => setRateLimit(event.currentTarget.value)}
                      disabled={Boolean(busy)}
                      placeholder="Unlimited"
                      spellCheck={false}
                    />
                    <small>For example, 5M or 750K.</small>
                  </label>

                  <label className="job-options-field">
                    <span>Retries</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={100}
                      step={1}
                      value={retries}
                      onChange={(event) => {
                        setRetries(event.currentTarget.value);
                        clearFieldError("retries");
                      }}
                      disabled={Boolean(busy)}
                      aria-invalid={Boolean(fieldErrors.retries)}
                      aria-describedby="job-options-retries-hint"
                    />
                    <small
                      id="job-options-retries-hint"
                      className={fieldErrors.retries ? "job-options-field-error" : undefined}
                    >
                      {fieldErrors.retries || "0–100 attempts."}
                    </small>
                  </label>

                  <label className="job-options-field">
                    <span>Concurrent fragments</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={16}
                      step={1}
                      value={concurrentFragments}
                      onChange={(event) => {
                        setConcurrentFragments(event.currentTarget.value);
                        clearFieldError("concurrentFragments");
                      }}
                      disabled={Boolean(busy)}
                      aria-invalid={Boolean(fieldErrors.concurrentFragments)}
                      aria-describedby="job-options-fragments-hint"
                    />
                    <small
                      id="job-options-fragments-hint"
                      className={
                        fieldErrors.concurrentFragments
                          ? "job-options-field-error"
                          : undefined
                      }
                    >
                      {fieldErrors.concurrentFragments || "1–16 parallel chunks."}
                    </small>
                  </label>

                  <label className="job-options-field">
                    <span>Proxy</span>
                    <input
                      type="text"
                      value={proxy}
                      onChange={(event) => setProxy(event.currentTarget.value)}
                      disabled={Boolean(busy)}
                      placeholder="socks5://127.0.0.1:1080"
                      spellCheck={false}
                    />
                    <small>Leave blank for a direct connection.</small>
                  </label>
                </div>
              </section>
            </div>
          </div>

          {error && (
            <p className="job-options-error" role="alert">
              {error}
            </p>
          )}

          <footer className="job-options-footer">
            <div className="job-options-status" aria-live="polite">
              {busyLabel ? (
                <>
                  <span className="job-options-spinner" aria-hidden="true" />
                  <span>{busyLabel}</span>
                </>
              ) : (
                <span>The original job and its history stay unchanged.</span>
              )}
            </div>
            <div className="job-options-actions">
              <button type="button" onClick={onClose} disabled={Boolean(busy)}>
                Cancel
              </button>
              <button
                className="job-options-primary"
                type="submit"
                disabled={Boolean(busy)}
              >
                {busy === "queueing" ? "Adding to queue…" : "Download again"}
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  );
}
