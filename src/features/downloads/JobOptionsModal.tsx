import { useRef, useState, type FormEvent } from "react";
import { enqueueJob } from "@/stores/downloads";
import { presets } from "@/stores/presets";
import { settings } from "@/stores/settings";
import { useStore } from "@/stores/store";
import { presetExtraArgs } from "@/lib/preset-args";
import { errorMessage } from "@/lib/errors";
import { jobFormSchema } from "@/lib/validation";
import DestinationPicker from "@/features/downloads/DestinationPicker";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import Spinner from "@/components/ui/Spinner";
import { cn } from "@/lib/cn";
import type { Job, JobSpec } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
interface Props {
  job: Job;
  onClose: () => void;
  onQueued: (id: string) => void;
}
type BusyState = "queueing" | null;
type FieldErrors = Partial<
  Record<
    "url" | "outputDir" | "retries" | "concurrentFragments" | "proxy",
    string
  >
>;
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
    String(initialNetwork?.concurrentFragments ?? defaults.concurrentFragments),
  );
  const [proxy, setProxy] = useState(initialNetwork?.proxy ?? defaults.proxy);
  const [busy, setBusy] = useState<BusyState>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  function applyPreset(presetId: string) {
    setSelectedPresetId(presetId);
    const preset = availablePresets.find(
      (candidate) => candidate.id === presetId,
    );
    if (!preset) return;
    setFormat(preset.format);
    setOutputTemplate(preset.outputTemplate ?? "");
    if (preset.outputDir) setOutputDir(preset.outputDir);
    setExtraArgs(presetExtraArgs(preset).join("\n"));
  }
  function clearFieldError(field: keyof FieldErrors) {
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = {
        ...current,
      };
      delete next[field];
      return next;
    });
    setError(null);
  }
  function formErrors(
    result: ReturnType<typeof jobFormSchema.safeParse>,
  ): FieldErrors {
    const next: FieldErrors = {};
    if (!result.success) {
      for (const issue of result.error.issues) {
        const field = issue.path[0] as keyof FieldErrors;
        if (
          field in next ||
          !(
            field in
            {
              url: true,
              outputDir: true,
              retries: true,
              concurrentFragments: true,
              proxy: true,
            }
          )
        )
          continue;
        next[field] = issue.message;
      }
    }
    return next;
  }
  async function queueAgain(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = jobFormSchema.safeParse({
      url,
      outputDir,
      retries,
      concurrentFragments,
      proxy,
    });
    const validationErrors = formErrors(form);
    setFieldErrors(validationErrors);
    setError(null);
    if (!form.success) {
      const firstInvalid = dialogRef.current?.querySelector<HTMLElement>(
        '[aria-invalid="true"]',
      );
      window.setTimeout(() => firstInvalid?.focus(), 0);
      return;
    }
    const clonedSpec: JobSpec = {
      ...job.spec,
      url: form.data.url,
      format: format.trim() || null,
      outputDir: form.data.outputDir,
      outputTemplate: outputTemplate.trim() || null,
      presetId: selectedPresetId || null,
      extraArgs: extraArgs
        .split(/\r?\n/)
        .map((argument) => argument.trim())
        .filter(Boolean),
      networkOptions: {
        rateLimit: rateLimit.trim(),
        ...(form.data.retries === undefined
          ? {}
          : {
              retries: form.data.retries,
            }),
        ...(form.data.concurrentFragments === undefined
          ? {}
          : {
              concurrentFragments: form.data.concurrentFragments,
            }),
        proxy: form.data.proxy,
      },
      collection: job.spec.collection
        ? {
            ...job.spec.collection,
          }
        : job.spec.collection,
      requestContext:
        form.data.url === job.spec.url ? job.spec.requestContext : undefined,
    };
    setBusy("queueing");
    try {
      const id = await enqueueJob(clonedSpec);
      if (!id) {
        setBusy(null);
        return;
      }
      onQueued(id);
      onClose();
    } catch (queueError) {
      setError(`Couldn’t queue this download: ${errorMessage(queueError)}`);
      setBusy(null);
    }
  }
  const collection = job.spec.collection;
  const busyLabel = busy === "queueing" ? "Adding to queue…" : null;
  return (
    <Dialog
      open
      disablePointerDismissal={Boolean(busy)}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        ref={dialogRef}
        showCloseButton={false}
        aria-labelledby="job-options-title"
        aria-describedby="job-options-description"
        aria-busy={Boolean(busy)}
        initialFocus={urlRef}
        className={cn(
          "flex max-h-[min(92vh,880px)] w-[min(980px,100%)] flex-col overflow-hidden rounded-2xl border border-border bg-panel",
          "shadow-[0_22px_72px_rgb(0_0_0/0.3),0_4px_18px_rgb(0_0_0/0.14)]",
          "max-panel:max-h-[95vh] max-panel:w-full max-panel:self-end max-panel:-mx-5 max-panel:-mb-5 max-panel:rounded-b-none max-panel:border-x-0 max-panel:border-b-0",
        )}
      >
        <header
          className={cn(
            "flex justify-between gap-6 pt-[1.3rem] pb-[1.15rem] max-xs:py-4",
            "px-[1.45rem] max-panel:px-4",
            "bg-[linear-gradient(112deg,color-mix(in_srgb,var(--accent)_8%,transparent),transparent_46%)]",
          )}
        >
          <div className="grid min-w-0 gap-[0.33rem]">
            <p className="m-0 text-muted uppercase text-micro font-extrabold leading-tight tracking-[0.13em]">
              New queue entry
            </p>
            <h2
              id="job-options-title"
              className="m-0 text-[clamp(1.35rem,2.8vw,1.75rem)] tracking-[-0.025em]"
            >
              Download again with options
            </h2>
            <p
              id="job-options-description"
              className="mt-[0.1rem] max-w-[620px] leading-[1.45] text-muted"
            >
              Start from this job’s recipe, then tune this copy without changing
              the original.
            </p>
          </div>
          <DialogClose
            className={cn(
              "min-h-10 rounded-lg border border-border bg-transparent px-[0.9rem] py-[0.67rem] text-inherit transition-[background-color,border-color] duration-120 ease-out motion-reduce:transition-none enabled:hover:bg-hover disabled:cursor-not-allowed disabled:opacity-55 focus-visible:ring-2 focus-visible:ring-focus-ring max-xs:w-full",
              "inline-grid size-10 flex-none place-items-center self-start rounded-full border-transparent p-0 text-lead text-muted",
            )}
            type="button"
            disabled={Boolean(busy)}
            aria-label="Close download options"
          >
            ✕
          </DialogClose>
        </header>

        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => void queueAgain(event)}
        >
          <div
            className={cn(
              "min-h-0 overflow-auto pt-5 pb-[1.4rem]",
              "px-[1.45rem] max-panel:px-4",
            )}
          >
            {collection && (
              <aside
                className={cn(
                  "relative mb-5 grid min-w-0 grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-[0.9rem] overflow-hidden",
                  "rounded-[10px] border border-[color-mix(in_srgb,var(--accent)_30%,var(--border))]",
                  "bg-[color-mix(in_srgb,var(--accent)_6%,var(--panel))] px-[0.9rem] py-[0.78rem]",
                  "after:pointer-events-none after:absolute after:inset-y-0 after:left-[calc(3.9rem-1px)] after:content-['']",
                  "after:border-l after:border-dashed after:border-[color-mix(in_srgb,var(--accent)_35%,var(--border))]",
                  "max-xs:grid-cols-[2.6rem_minmax(0,1fr)] max-xs:after:left-[calc(3.5rem-1px)]",
                )}
                aria-label="Collection context"
              >
                <div
                  className="relative z-1 text-center font-mono text-lead font-extrabold tracking-[-0.03em] text-accent"
                  aria-hidden="true"
                >
                  {String(collection.index).padStart(2, "0")}
                </div>
                <div className="grid min-w-0 gap-[0.13rem]">
                  <span className="text-micro font-bold tracking-[0.08em] text-muted uppercase">
                    From collection
                  </span>
                  <strong className="truncate text-body" dir="auto">
                    {collection.title || "Untitled collection"}
                  </strong>
                  <span
                    className="truncate font-mono text-micro font-normal tracking-normal text-muted normal-case"
                    title={collection.sourceUrl}
                  >
                    {collection.sourceUrl}
                  </span>
                </div>
                <span
                  className={cn(
                    "text-micro font-bold tracking-[0.08em] text-muted uppercase",
                    "pl-3 whitespace-nowrap max-xs:col-start-2 max-xs:pl-0",
                  )}
                >
                  Item {collection.index} of {collection.total}
                </span>
              </aside>
            )}

            <div className="grid grid-cols-[minmax(0,1.65fr)_minmax(250px,0.78fr)] gap-6 max-panel:grid-cols-1 max-panel:gap-[1.4rem]">
              <section
                className="min-w-0"
                aria-labelledby="job-options-recipe-title"
              >
                <div className="mb-4 flex items-start justify-between gap-4">
                  <div>
                    <p className="m-0 text-muted uppercase text-micro font-extrabold leading-tight tracking-[0.13em]">
                      Download recipe
                    </p>
                    <h3
                      id="job-options-recipe-title"
                      className="mt-[0.24rem] mb-0 text-lead"
                    >
                      Source and output
                    </h3>
                  </div>
                  <span className="max-w-[240px] truncate pt-[0.12rem] text-mini text-muted max-xs:hidden">
                    Cloned from{" "}
                    <bdi>{job.spec.title || "the original job"}</bdi>
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-x-[0.85rem] gap-y-[0.95rem] max-xs:grid-cols-1">
                  <Label
                    className={cn(
                      "grid min-w-0 content-start gap-[0.38rem]",
                      "col-span-full max-xs:col-auto",
                    )}
                  >
                    <span className="text-compact font-semibold text-text">
                      URL
                    </span>
                    <Input
                      className="w-full min-w-0 rounded-lg border border-border bg-input text-inherit placeholder:text-muted placeholder:opacity-70 disabled:opacity-66 focus:border-accent focus:ring-2 focus:ring-focus-ring aria-invalid:border-danger min-h-[42px] px-[0.78rem] py-[0.68rem]"
                      ref={urlRef}
                      type="url"
                      value={url}
                      onChange={(event) => {
                        setUrl(event.currentTarget.value);
                        clearFieldError("url");
                      }}
                      disabled={Boolean(busy)}
                      spellCheck={false}
                      aria-invalid={Boolean(fieldErrors.url)}
                      aria-describedby={
                        fieldErrors.url ? "job-options-url-error" : undefined
                      }
                    />

                    {fieldErrors.url && (
                      <small
                        id="job-options-url-error"
                        className="text-mini leading-[1.35] text-danger"
                      >
                        {fieldErrors.url}
                      </small>
                    )}
                  </Label>

                  <Label className="grid min-w-0 content-start gap-[0.38rem]">
                    <span className="text-compact font-semibold text-text">
                      Preset
                    </span>
                    <Select
                      value={selectedPresetId}
                      onValueChange={(value) => applyPreset(value ?? "")}
                      disabled={Boolean(busy)}
                    >
                      <SelectTrigger className="w-full min-w-0 rounded-lg border border-border bg-input text-inherit placeholder:text-muted placeholder:opacity-70 disabled:opacity-66 focus:border-accent focus:ring-2 focus:ring-focus-ring aria-invalid:border-danger min-h-[42px] px-[0.78rem] py-[0.68rem]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="">Custom recipe</SelectItem>
                        {availablePresets.map((preset) => (
                          <SelectItem key={preset.id} value={preset.id}>
                            {preset.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <small className="text-mini leading-[1.35] text-muted">
                      Applying a preset updates format, naming, and processing
                      flags.
                    </small>
                  </Label>

                  <Label className="grid min-w-0 content-start gap-[0.38rem]">
                    <span className="text-compact font-semibold text-text">
                      Format selector
                    </span>
                    <Input
                      className="w-full min-w-0 rounded-lg border border-border bg-input text-inherit placeholder:text-muted placeholder:opacity-70 disabled:opacity-66 focus:border-accent focus:ring-2 focus:ring-focus-ring aria-invalid:border-danger min-h-[42px] px-[0.78rem] py-[0.68rem]"
                      type="text"
                      value={format}
                      onChange={(event) => setFormat(event.currentTarget.value)}
                      disabled={Boolean(busy)}
                      placeholder="Use yt-dlp’s best format"
                      spellCheck={false}
                    />

                    <small className="text-mini leading-[1.35] text-muted">
                      Passed to yt-dlp as the format selection.
                    </small>
                  </Label>

                  <Label className="grid min-w-0 content-start gap-[0.38rem]">
                    <span className="text-compact font-semibold text-text">
                      Output template
                    </span>
                    <Input
                      className="w-full min-w-0 rounded-lg border border-border bg-input text-inherit placeholder:text-muted placeholder:opacity-70 disabled:opacity-66 focus:border-accent focus:ring-2 focus:ring-focus-ring aria-invalid:border-danger min-h-[42px] px-[0.78rem] py-[0.68rem]"
                      type="text"
                      value={outputTemplate}
                      onChange={(event) =>
                        setOutputTemplate(event.currentTarget.value)
                      }
                      disabled={Boolean(busy)}
                      placeholder="%(title)s [%(id)s].%(ext)s"
                      spellCheck={false}
                    />

                    <small className="text-mini leading-[1.35] text-muted">
                      Leave blank to use yt-dlp’s default name.
                    </small>
                  </Label>

                  <Label
                    className={cn(
                      "grid min-w-0 content-start gap-[0.38rem]",
                      "col-span-full max-xs:col-auto",
                    )}
                  >
                    <span className="text-compact font-semibold text-text">
                      Output directory
                    </span>
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-[0.55rem] max-xs:grid-cols-1">
                      <Input
                        className="w-full min-w-0 rounded-lg border border-border bg-input text-inherit placeholder:text-muted placeholder:opacity-70 disabled:opacity-66 focus:border-accent focus:ring-2 focus:ring-focus-ring aria-invalid:border-danger min-h-[42px] px-[0.78rem] py-[0.68rem]"
                        type="text"
                        value={outputDir}
                        onChange={(event) => {
                          setOutputDir(event.currentTarget.value);
                          clearFieldError("outputDir");
                        }}
                        disabled={Boolean(busy)}
                        spellCheck={false}
                        aria-invalid={Boolean(fieldErrors.outputDir)}
                        aria-describedby={
                          fieldErrors.outputDir
                            ? "job-options-output-error"
                            : "job-options-output-hint"
                        }
                      />

                      <DestinationPicker
                        value={outputDir.trim()}
                        onChange={(dir) => {
                          setOutputDir(dir);
                          clearFieldError("outputDir");
                        }}
                        disabled={Boolean(busy)}
                        ariaLabel="Pick a recent or new folder"
                        triggerClassName="min-h-[42px] rounded-lg px-[0.78rem]"
                      />
                    </div>
                    {fieldErrors.outputDir ? (
                      <small
                        id="job-options-output-error"
                        className="text-mini leading-[1.35] text-danger"
                      >
                        {fieldErrors.outputDir}
                      </small>
                    ) : (
                      <small
                        id="job-options-output-hint"
                        className="text-mini leading-[1.35] text-muted"
                      >
                        Use an absolute macOS, Linux, or Windows folder path.
                      </small>
                    )}
                  </Label>

                  <Label
                    className={cn(
                      "grid min-w-0 content-start gap-[0.38rem]",
                      "col-span-full max-xs:col-auto",
                    )}
                  >
                    <span className="text-compact font-semibold text-text">
                      Extra arguments
                    </span>
                    <Textarea
                      className="w-full min-w-0 rounded-lg border border-border bg-input text-inherit placeholder:text-muted placeholder:opacity-70 disabled:opacity-66 focus:border-accent focus:ring-2 focus:ring-focus-ring aria-invalid:border-danger min-h-[102px] resize-y px-[0.78rem] py-[0.72rem] font-mono text-compact leading-[1.55]"
                      value={extraArgs}
                      onChange={(event) =>
                        setExtraArgs(event.currentTarget.value)
                      }
                      disabled={Boolean(busy)}
                      rows={4}
                      placeholder={"--merge-output-format\nmp4"}
                      spellCheck={false}
                    />

                    <small className="text-mini leading-[1.35] text-muted">
                      One argument per line. Values containing spaces stay
                      together.
                    </small>
                  </Label>
                </div>
              </section>

              <section
                className="min-w-0 border-l border-border pl-[1.45rem] max-panel:border-t max-panel:border-l-0 max-panel:pt-[1.3rem] max-panel:pr-0 max-panel:pb-0 max-panel:pl-0"
                aria-labelledby="job-options-network-title"
              >
                <div className="mb-4 grid gap-[0.24rem]">
                  <p className="m-0 text-muted uppercase text-micro font-extrabold leading-tight tracking-[0.13em]">
                    Per-job controls
                  </p>
                  <h3
                    id="job-options-network-title"
                    className="mt-[0.24rem] mb-0 text-lead"
                  >
                    Network
                  </h3>
                  <p className="mt-[0.12rem] mb-0 text-mini leading-[1.4] text-muted">
                    These values travel with this queue entry only.
                  </p>
                </div>

                <div className="grid gap-[0.9rem] max-panel:grid-cols-2 max-xs:grid-cols-1">
                  <Label className="grid min-w-0 content-start gap-[0.38rem]">
                    <span className="text-compact font-semibold text-text">
                      Rate limit
                    </span>
                    <Input
                      className="w-full min-w-0 rounded-lg border border-border bg-input text-inherit placeholder:text-muted placeholder:opacity-70 disabled:opacity-66 focus:border-accent focus:ring-2 focus:ring-focus-ring aria-invalid:border-danger min-h-[42px] px-[0.78rem] py-[0.68rem]"
                      type="text"
                      value={rateLimit}
                      onChange={(event) =>
                        setRateLimit(event.currentTarget.value)
                      }
                      disabled={Boolean(busy)}
                      placeholder="Unlimited"
                      spellCheck={false}
                    />

                    <small className="text-mini leading-[1.35] text-muted">
                      For example, 5M or 750K.
                    </small>
                  </Label>

                  <Label className="grid min-w-0 content-start gap-[0.38rem]">
                    <span className="text-compact font-semibold text-text">
                      Retries
                    </span>
                    <Input
                      className="w-full min-w-0 rounded-lg border border-border bg-input text-inherit placeholder:text-muted placeholder:opacity-70 disabled:opacity-66 focus:border-accent focus:ring-2 focus:ring-focus-ring aria-invalid:border-danger min-h-[42px] px-[0.78rem] py-[0.68rem]"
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
                      className={cn(
                        "text-mini leading-[1.35] text-muted",
                        fieldErrors.retries && "text-danger",
                      )}
                    >
                      {fieldErrors.retries || "0–100 attempts."}
                    </small>
                  </Label>

                  <Label className="grid min-w-0 content-start gap-[0.38rem]">
                    <span className="text-compact font-semibold text-text">
                      Concurrent fragments
                    </span>
                    <Input
                      className="w-full min-w-0 rounded-lg border border-border bg-input text-inherit placeholder:text-muted placeholder:opacity-70 disabled:opacity-66 focus:border-accent focus:ring-2 focus:ring-focus-ring aria-invalid:border-danger min-h-[42px] px-[0.78rem] py-[0.68rem]"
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
                      className={cn(
                        "text-mini leading-[1.35] text-muted",
                        fieldErrors.concurrentFragments && "text-danger",
                      )}
                    >
                      {fieldErrors.concurrentFragments ||
                        "1–16 parallel chunks."}
                    </small>
                  </Label>

                  <Label className="grid min-w-0 content-start gap-[0.38rem]">
                    <span className="text-compact font-semibold text-text">
                      Proxy
                    </span>
                    <Input
                      className="w-full min-w-0 rounded-lg border border-border bg-input text-inherit placeholder:text-muted placeholder:opacity-70 disabled:opacity-66 focus:border-accent focus:ring-2 focus:ring-focus-ring aria-invalid:border-danger min-h-[42px] px-[0.78rem] py-[0.68rem]"
                      type="text"
                      value={proxy}
                      onChange={(event) => {
                        setProxy(event.currentTarget.value);
                        clearFieldError("proxy");
                      }}
                      disabled={Boolean(busy)}
                      placeholder="socks5://127.0.0.1:1080"
                      spellCheck={false}
                      aria-invalid={Boolean(fieldErrors.proxy)}
                      aria-describedby="job-options-proxy-hint"
                    />

                    <small
                      id="job-options-proxy-hint"
                      className={cn(
                        "text-mini leading-[1.35] text-muted",
                        fieldErrors.proxy && "text-danger",
                      )}
                    >
                      {fieldErrors.proxy ||
                        "Leave blank for a direct connection."}
                    </small>
                  </Label>
                </div>
              </section>
            </div>
          </div>

          {error && (
            <p
              className={cn(
                "m-0 border-t border-edge-danger bg-danger/6 py-[0.78rem] text-compact leading-[1.45] text-danger",
                "px-[1.45rem] max-panel:px-4",
              )}
              role="alert"
            >
              {error}
            </p>
          )}

          <footer
            className={cn(
              "flex items-center justify-between gap-4 py-4",
              "bg-[color-mix(in_srgb,var(--panel)_96%,var(--bg))]",
              "px-[1.45rem] max-panel:px-4",
              "max-xs:flex-col max-xs:items-stretch",
            )}
          >
            <div
              className="flex min-w-0 items-center gap-2 text-mini leading-[1.35] text-muted"
              aria-live="polite"
            >
              {busyLabel ? (
                <>
                  <Spinner />
                  <span>{busyLabel}</span>
                </>
              ) : (
                <span>The original job and its history stay unchanged.</span>
              )}
            </div>
            <div className="flex flex-none gap-[0.55rem] max-xs:grid max-xs:grid-cols-[1fr_1.35fr]">
              <Button
                className="max-xs:w-full"
                type="button"
                variant="outline"
                size="cta"
                onClick={onClose}
                disabled={Boolean(busy)}
              >
                Cancel
              </Button>
              <Button
                className="max-xs:w-full"
                type="submit"
                size="cta"
                disabled={Boolean(busy)}
              >
                {busy === "queueing" ? "Adding to queue…" : "Download again"}
              </Button>
            </div>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
