import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
} from "react";
import { api } from "../lib/api";
import type { ExtractionResult } from "../lib/types";
import "./UrlBar.css";

export interface UrlBarProps {
  onProbe: (r: ExtractionResult) => void;
}

const URL_KEY = "fetchlane-url-input";

export function UrlBar({ onProbe }: UrlBarProps) {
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
    <div className="url-bar-root">
      <div className="url-bar">
        <div className="input-wrap">
          <input
            type="text"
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
        <button
          onClick={() => void probe()}
          disabled={loading || !url.trim()}
        >
          {loading ? "Probing…" : "Probe"}
        </button>
      </div>
      {loading && (
        <div className="progress-bar">
          <div className="progress-fill" />
        </div>
      )}
      {error && <p className="err">{error}</p>}
    </div>
  );
}

export default UrlBar;
