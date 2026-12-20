import { useRef, useState, type ComponentProps, type SubmitEvent } from "react";
import { enqueueJob } from "@/stores/downloads";
import { settings } from "@/stores/settings";
import { recoveryAction } from "@/lib/recovery";
import { errorMessage } from "@/lib/errors";
import { jobFormSchema } from "@/lib/validation";
import DestinationPicker from "@/features/downloads/DestinationPicker";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MAX_CONCURRENT_FRAGMENTS,
  MAX_NETWORK_RETRIES,
  type Job,
} from "@/lib/types";

interface Props {
  job: Job;
  onClose: () => void;
  onQueued: () => void;
}

export default function JobOptionsModal({ job, onClose, onQueued }: Props) {
  const { spec } = job;
  const [draft, setDraft] = useState(() => {
    const network = { ...settings.getState(), ...spec.networkOptions };
    return {
      url: spec.url,
      format: spec.format ?? "",
      outputDir: spec.outputDir,
      outputTemplate: spec.outputTemplate ?? "",
      extraArgs: spec.extraArgs.join("\n"),
      rateLimit: network.rateLimit,
      retries: String(network.retries),
      concurrentFragments: String(network.concurrentFragments),
      proxy: network.proxy,
    };
  });
  type Field = keyof typeof draft;
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<Field, string>>
  >({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const focusRef = useRef<HTMLInputElement>(null);
  const focusField = recoveryAction(job).field;

  function update(field: Field, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    if (fieldErrors[field])
      setFieldErrors((current) => ({ ...current, [field]: undefined }));
    setError(null);
  }

  async function queueAgain(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const element = event.currentTarget;
    const result = jobFormSchema.safeParse(draft);
    setError(null);
    if (!result.success) {
      showFieldErrors(result.error.issues, element);
      return;
    }
    setFieldErrors({});
    const { url, outputDir, retries, concurrentFragments, proxy } = result.data;
    setBusy(true);
    let id: string | null;
    try {
      id = await enqueueJob({
        ...spec,
        ...(url === spec.url
          ? {}
          : {
              referer: undefined,
              sourcePage: undefined,
              title: null,
              collection: null,
              playlistItems: null,
            }),
        url,
        outputDir,
        format: draft.format.trim() || null,
        outputTemplate: draft.outputTemplate.trim() || null,
        extraArgs: draft.extraArgs
          .split(/\r?\n/)
          .map((arg) => arg.trim())
          .filter(Boolean),
        networkOptions: {
          rateLimit: draft.rateLimit.trim(),
          proxy,
          ...(retries === undefined ? {} : { retries }),
          ...(concurrentFragments === undefined ? {} : { concurrentFragments }),
        },
      });
    } catch (cause) {
      setError(`Couldn’t queue this download: ${errorMessage(cause)}`);
      return;
    } finally {
      setBusy(false);
    }
    if (!id) return;
    onQueued();
    onClose();
  }

  // Marks each invalid field and moves focus to the first one.
  function showFieldErrors(
    issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
    form: HTMLFormElement,
  ) {
    const errors: typeof fieldErrors = {};
    for (const issue of issues)
      errors[issue.path[0] as Field] ??= issue.message;
    setFieldErrors(errors);
    const first = issues[0];
    if (first)
      form
        .querySelector<HTMLInputElement>(`[name="${String(first.path[0])}"]`)
        ?.focus();
  }

  function input(
    name: Field,
    label: string,
    props: ComponentProps<typeof Input> = {},
    hint?: string,
  ) {
    const message = fieldErrors[name];
    const descriptionId = `download-again-${name}`;
    return (
      <Label className="grid min-w-0 gap-1.5">
        {label}
        <Input
          {...props}
          name={name}
          ref={focusField === name ? focusRef : undefined}
          value={draft[name]}
          onChange={(event) => update(name, event.currentTarget.value)}
          disabled={busy}
          spellCheck={false}
          aria-invalid={Boolean(message)}
          aria-describedby={message || hint ? descriptionId : undefined}
        />
        {(message || hint) && (
          <small
            id={descriptionId}
            className={message ? "text-danger" : "text-muted"}
          >
            {message || hint}
          </small>
        )}
      </Label>
    );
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
        initialFocus={focusRef}
        className="max-h-[90vh] max-w-3xl overflow-auto"
      >
        <DialogTitle className="mb-4 text-title font-semibold">
          Download again with options
        </DialogTitle>
        {spec.collection && (
          <p className="mb-4 break-words text-compact text-muted">
            {spec.collection.title || spec.collection.sourceUrl} · Item{" "}
            {spec.collection.index} of {spec.collection.total}
          </p>
        )}
        <form
          noValidate
          onSubmit={(event) => void queueAgain(event)}
          aria-busy={busy}
          className="grid gap-4"
        >
          {input("url", "URL", { type: "url" })}
          <div className="grid gap-3 sm:grid-cols-2">
            {input("format", "Format selector", {
              placeholder: "Best available",
            })}
            {input("outputTemplate", "Output template", {
              placeholder: "yt-dlp default",
            })}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {input("outputDir", "Output directory")}
            <DestinationPicker
              value={draft.outputDir.trim()}
              onChange={(dir) => update("outputDir", dir)}
              disabled={busy}
              ariaLabel="Pick a recent or new folder"
              className="self-start sm:mt-6"
            />
          </div>
          <Label className="grid gap-1.5">
            Extra arguments
            <Textarea
              rows={4}
              className="resize-y font-mono"
              value={draft.extraArgs}
              onChange={(event) =>
                update("extraArgs", event.currentTarget.value)
              }
              disabled={busy}
              spellCheck={false}
              aria-describedby="download-again-args"
            />
            <small id="download-again-args" className="text-muted">
              One argument per line. Values containing spaces stay together.
            </small>
          </Label>
          <fieldset className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
            <legend className="pr-2 font-semibold">Network</legend>
            {input(
              "rateLimit",
              "Rate limit",
              { placeholder: "Unlimited" },
              "For example, 5M or 750K.",
            )}
            {input("retries", "Retries", {
              type: "number",
              min: 0,
              max: MAX_NETWORK_RETRIES,
            })}
            {input("concurrentFragments", "Concurrent fragments", {
              type: "number",
              min: 1,
              max: MAX_CONCURRENT_FRAGMENTS,
            })}
            {input(
              "proxy",
              "Proxy",
              { placeholder: "https://proxy.example.com:8443" },
              "Leave blank for a direct connection.",
            )}
          </fieldset>
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Adding to queue…" : "Download again"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
