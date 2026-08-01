import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
} from "react";
import { api } from "../lib/api";
import ProgressBar from "./ui/ProgressBar";
import { cn } from "../lib/cn";
import type { ExtractionResult } from "../lib/types";

/** Shared between the Probe and Batch import buttons; they differ only in colour. */
const BUTTON_BASE =
  "cursor-pointer rounded-lg px-[1.2rem] py-[0.6rem] font-semibold disabled:cursor-not-allowed disabled:opacity-50 max-sm:flex-1";

export interface UrlBarProps {
  onProbe: (r: ExtractionResult) => void;
  urlRequest?: { url: string; id: number } | null;
  onBatchImport?: () => void;
}

const URL_KEY = "fetchlane-url-input";

export function UrlBar({ onProbe, urlRequest, onBatchImport }: UrlBarProps) {
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const urlRef = useRef(url);

  useEffect(() => {
    const storedUrl = localStorage.getItem(URL_KEY) ?? "";
    urlRef.current = storedUrl;
    setUrl(storedUrl);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    if (url) localStorage.setItem(URL_KEY, url);
    else localStorage.removeItem(URL_KEY);
  }, [hydrated, url]);

  useEffect(() => {
    if (!urlRequest) return;
    urlRef.current = urlRequest.url;
    setUrl(urlRequest.url);
    setError(null);
  }, [urlRequest]);

  const probe = useCallback(async () => {
    const nextUrl = urlRef.current.trim();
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
  }, [onProbe]);

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData?.getData("text")?.trim();
    if (text && /^https?:\/\//.test(text)) {
      // Defer so React processes the input event and updates the value first.
      window.setTimeout(() => {
        if (urlRef.current.trim() === text) void probe();
      }, 0);
    }
  }

  return (
    <div>
      <div className="flex items-stretch gap-2 max-sm:flex-wrap">
        <div className="relative flex-1 max-sm:basis-full">
          <input
            className="w-full rounded-lg border border-border bg-input px-[0.8rem] py-[0.6rem] text-base text-inherit focus:border-accent focus:outline-none"
            type="text"
            aria-label="Video URL"
            aria-describedby={error ? "url-probe-error" : undefined}
            placeholder="Paste a URL — YouTube, Twitch, Vimeo, TikTok, Twitter/X, …"
            value={url}
            onChange={(event) => {
              urlRef.current = event.target.value;
              setUrl(event.target.value);
            }}
            onPaste={onPaste}
            onKeyDown={(event) => {
              if (event.key === "Enter") void probe();
            }}
            disabled={loading}
          />
        </div>
        {onBatchImport && (
          <button
            type="button"
            className={cn(
              BUTTON_BASE,
              "border border-border bg-panel text-muted",
              "enabled:hover:border-accent enabled:hover:text-accent",
            )}
            onClick={onBatchImport}
            disabled={loading}
          >
            Batch import
          </button>
        )}
        <button
          className={cn(BUTTON_BASE, "bg-accent text-accent-contrast")}
          onClick={() => void probe()}
          disabled={loading || !url.trim()}
        >
          {loading ? "Probing…" : "Probe"}
        </button>
      </div>
      {loading && (
        <ProgressBar
          percent={null}
          indeterminate
          label="Checking URL"
          valueText="Checking the URL for downloadable media"
          className="mt-1.5 h-[3px] rounded-sm bg-hover"
          fillClassName="rounded-sm bg-accent"
        />
      )}
      {error && (
        <p className="mt-2 mb-0 text-[0.9rem] text-danger" id="url-probe-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export default UrlBar;
