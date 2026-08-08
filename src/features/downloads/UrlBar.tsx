import { useCallback, useState } from "react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { httpUrlSchema } from "@/lib/validation";
import { Label } from "@/components/ui/label";
import type { ExtractionResult } from "@/lib/types";
import { downloadDraft, setDraftUrl } from "@/stores/download-draft";
import { useStore } from "@/stores/store";
import { Globe2 } from "lucide-react";
export interface UrlBarProps {
  onProbe: (r: ExtractionResult) => void;
  onBatchImport?: () => void;
}
export function UrlBar({ onProbe, onBatchImport }: UrlBarProps) {
  const { url } = useStore(downloadDraft);
  const [loading, setLoading] = useState(false);
  const [openingBrowser, setOpeningBrowser] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const validatedUrl = useCallback((): string | null => {
    const nextUrl = downloadDraft.getSnapshot().url.trim();
    if (!nextUrl) return null;
    const validation = httpUrlSchema.safeParse(nextUrl);
    if (!validation.success) {
      setError(validation.error.issues[0]?.message ?? "Enter a valid URL.");
      return null;
    }
    return nextUrl;
  }, []);
  const probe = useCallback(async () => {
    const nextUrl = validatedUrl();
    if (!nextUrl) return;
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
  }, [onProbe, validatedUrl]);
  const openBrowser = useCallback(async () => {
    const nextUrl = validatedUrl();
    if (!nextUrl) return;
    setOpeningBrowser(true);
    setError(null);
    try {
      await api.openBuiltinBrowser(nextUrl);
    } catch (browserError) {
      setError(String(browserError));
    } finally {
      setOpeningBrowser(false);
    }
  }, [validatedUrl]);
  return (
    <div>
      <div className="flex items-stretch gap-2 max-sm:flex-wrap">
        <div className="relative flex-1 max-sm:basis-full">
          <Label htmlFor="url-probe-input" className="sr-only">
            Video URL
          </Label>
          <Input
            className="h-auto px-[0.8rem] py-[0.6rem] text-lead text-inherit focus:border-accent focus-visible:ring-0"
            type="text"
            id="url-probe-input"
            aria-label="Video URL"
            aria-describedby={error ? "url-probe-error" : undefined}
            placeholder="Paste a URL — YouTube, Twitch, Vimeo, TikTok, Twitter/X, …"
            value={url}
            onChange={(event) => setDraftUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void probe();
            }}
            disabled={loading || openingBrowser}
          />
        </div>
        {onBatchImport && (
          <Button
            type="button"
            variant="outline"
            size="cta"
            className="max-sm:flex-1"
            onClick={onBatchImport}
            disabled={loading || openingBrowser}
          >
            Batch import
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="cta"
          className="max-sm:flex-1"
          onClick={() => void openBrowser()}
          disabled={loading || openingBrowser || !url.trim()}
        >
          <Globe2 aria-hidden="true" className="size-4" />
          {openingBrowser ? "Opening…" : "Browser"}
        </Button>
        <Button
          size="cta"
          className="max-sm:flex-1"
          onClick={() => void probe()}
          disabled={loading || openingBrowser || !url.trim()}
        >
          {loading ? "Probing…" : "Probe"}
        </Button>
      </div>
      {loading && (
        <Progress
          value={null}
          aria-label="Checking URL"
          aria-valuetext="Checking the URL for downloadable media"
          className="mt-1.5 h-[3px] rounded-sm bg-hover"
          indicatorClassName="w-2/5 animate-progress-slide rounded-sm bg-accent motion-reduce:w-full motion-reduce:animate-none"
        />
      )}
      {error && (
        <p
          className="mt-2 mb-0 text-body text-danger"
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
