import { useCallback, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/cn";
import { httpUrlSchema } from "@/lib/validation";
import { Label } from "@/components/ui/label";
import type { ExtractionResult } from "@/lib/types";

/** Shared between the Probe and Batch import buttons; they differ only in colour. */
const BUTTON_BASE =
  "cursor-pointer rounded-lg px-[1.2rem] py-[0.6rem] font-semibold disabled:cursor-not-allowed disabled:opacity-50 max-sm:flex-1";

export interface UrlBarProps {
  onProbe: (r: ExtractionResult) => void;
  onBatchImport?: () => void;
}

export function UrlBar({ onProbe, onBatchImport }: UrlBarProps) {
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urlRef = useRef(url);

  const probe = useCallback(async () => {
    const nextUrl = urlRef.current.trim();
    if (!nextUrl) return;

    const validation = httpUrlSchema.safeParse(nextUrl);
    if (!validation.success) {
      setError(validation.error.issues[0]?.message ?? "Enter a valid URL.");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const result = await api.probeUrl(nextUrl);
      onProbe(result);
    } catch (probeError) {
      setError(String(probeError));
    } finally {
      setLoading(false);
    }
  }, [onProbe]);

  return (
    <div>
      <div className="flex items-stretch gap-2 max-sm:flex-wrap">
        <div className="relative flex-1 max-sm:basis-full">
          <Label htmlFor="url-probe-input" className="sr-only">
            Video URL
          </Label>
          <Input
            className="h-auto px-[0.8rem] py-[0.6rem] text-base text-inherit focus:border-accent focus-visible:ring-0"
            type="text"
            id="url-probe-input"
            aria-label="Video URL"
            aria-describedby={error ? "url-probe-error" : undefined}
            placeholder="Paste a URL — YouTube, Twitch, Vimeo, TikTok, Twitter/X, …"
            value={url}
            onChange={(event) => {
              urlRef.current = event.target.value;
              setUrl(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") void probe();
            }}
            disabled={loading}
          />
        </div>
        {onBatchImport && (
          <Button
            type="button"
            variant="outline"
            className={cn(
              BUTTON_BASE,
              "border border-border bg-panel text-muted",
              "enabled:hover:border-accent enabled:hover:bg-hover enabled:hover:text-text",
            )}
            onClick={onBatchImport}
            disabled={loading}
          >
            Batch import
          </Button>
        )}
        <Button
          variant="default"
          className={cn(
            BUTTON_BASE,
            "bg-accent text-accent-contrast enabled:hover:bg-accent-hover",
          )}
          onClick={() => void probe()}
          disabled={loading || !url.trim()}
        >
          {loading ? "Probing…" : "Probe"}
        </Button>
      </div>
      {loading && (
        <Progress
          value={null}
          aria-label="Checking URL"
          aria-valuetext="Checking the URL for downloadable media"
          className="mt-1.5 h-[3px] rounded-sm bg-hover [&_[data-slot=progress-indicator]]:w-2/5 [&_[data-slot=progress-indicator]]:animate-progress-slide [&_[data-slot=progress-indicator]]:rounded-sm [&_[data-slot=progress-indicator]]:bg-accent motion-reduce:[&_[data-slot=progress-indicator]]:w-full motion-reduce:[&_[data-slot=progress-indicator]]:animate-none"
        />
      )}
      {error && (
        <p
          className="mt-2 mb-0 text-[0.9rem] text-danger"
          id="url-probe-error"
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  );
}

export default UrlBar;
