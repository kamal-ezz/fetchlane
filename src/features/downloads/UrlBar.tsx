import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { httpUrlError } from "@/lib/url-validation";
import { Label } from "@/components/ui/label";
import {
  checkDraftUrl,
  downloadDraft,
  setDraftUrl,
} from "@/stores/download-draft";
import { useStore } from "zustand";
import { ClipboardPaste, Link2, Plus, X } from "lucide-react";
// Links already offered from the clipboard or checked, so a copied link is
// suggested once rather than every time the window gets focus.
const seenLinks = new Set<string>();

// Offers a link on the clipboard that has not been offered before. A link
// read after the component has gone stays unseen, to be offered next time.
async function offerClipboardLink(
  isCurrent: () => boolean,
  offer: (link: string) => void,
): Promise<void> {
  const found = await api.clipboardReadUrl().catch(() => null);
  if (!isCurrent() || !found || seenLinks.has(found)) return;
  seenLinks.add(found);
  offer(found);
}

function useClipboardLink(): [string | null, () => void] {
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    const look = () => void offerClipboardLink(() => current, setLink);
    look();
    window.addEventListener("focus", look);
    return () => {
      current = false;
      window.removeEventListener("focus", look);
    };
  }, []);
  const dismiss = useCallback(() => setLink(null), []);
  return [link, dismiss];
}

// "vimeo.com/76979871" rather than the full URL with its scheme and query.
function shortLink(link: string): string {
  const url = URL.parse(link);
  if (!url) return link;
  return `${url.hostname.replace(/^www\./, "")}${url.pathname === "/" ? "" : url.pathname}${url.search}`;
}

interface UrlBarProps {
  onBatchImport?: () => void;
}
export default function UrlBar({ onBatchImport }: UrlBarProps) {
  const { url, checking: loading, error } = useStore(downloadDraft);
  const [clipboardLink, dismissClipboardLink] = useClipboardLink();
  function probe() {
    const pending = checkDraftUrl();
    const checked = downloadDraft.getState();
    if (checked.checking) {
      seenLinks.add(checked.url.trim());
      dismissClipboardLink();
    }
    void pending;
  }
  function checkLink(link: string) {
    setDraftUrl(link);
    probe();
  }
  return (
    <div>
      <div className="flex items-center gap-2 rounded-lg border border-control-border bg-input p-1.5 transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none has-[input:focus-visible]:border-accent has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-focus-ring max-sm:flex-wrap">
        <div className="flex min-w-0 flex-1 items-center pl-3 max-sm:basis-full">
          <Link2
            size={18}
            className="shrink-0 text-muted"
            strokeWidth={1.6}
            aria-hidden="true"
          />
          <Label htmlFor="url-probe-input" className="sr-only">
            Video URL
          </Label>
          <Input
            className="h-11 border-0 bg-transparent px-3 text-lead text-inherit focus-visible:outline-none focus-visible:ring-0"
            type="text"
            id="url-probe-input"
            aria-label="Video URL"
            title="New download (Ctrl/⌘ + N)"
            aria-keyshortcuts="Control+N Meta+N"
            aria-describedby={error ? "url-probe-error" : undefined}
            placeholder="Paste a link…"
            aria-invalid={Boolean(error)}
            value={url}
            onChange={(event) => setDraftUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") probe();
            }}
            onPaste={(event) => {
              // Pasting a link into an empty box checks it straight away.
              const pasted = event.clipboardData.getData("text").trim();
              const input = event.currentTarget;
              const replacesAll =
                !input.value.trim() ||
                (input.selectionStart === 0 &&
                  input.selectionEnd === input.value.length);
              if (!replacesAll || !pasted || httpUrlError(pasted)) return;
              event.preventDefault();
              checkLink(pasted);
            }}
          />
        </div>
        <div className="flex shrink-0 items-center max-sm:w-full">
          <Button
            size="cta"
            className="max-sm:flex-1"
            onClick={probe}
            disabled={loading || !url.trim()}
          >
            {loading ? "Checking…" : "Check link"}
          </Button>
        </div>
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
      {clipboardLink && !loading && clipboardLink !== url.trim() && (
        <div
          className="mt-2 flex min-w-0 items-center gap-2 rounded-md border border-border bg-hover/40 py-1 pr-1 pl-3 text-compact"
          role="status"
        >
          <ClipboardPaste
            size={15}
            strokeWidth={1.8}
            className="shrink-0 text-muted"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate" title={clipboardLink}>
            <span className="text-muted">Copied link: </span>
            {shortLink(clipboardLink)}
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => checkLink(clipboardLink)}
          >
            Check it
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="px-2 text-muted"
            aria-label="Dismiss copied link"
            onClick={dismissClipboardLink}
          >
            <X size={15} strokeWidth={1.8} aria-hidden="true" />
          </Button>
        </div>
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
      {onBatchImport && (
        <div className="mt-3 flex justify-end">
          <Button
            type="button"
            variant="subtle"
            size="toolbar"
            onClick={onBatchImport}
            disabled={loading}
          >
            <Plus size={14} strokeWidth={1.8} aria-hidden="true" />
            Batch import
          </Button>
        </div>
      )}
    </div>
  );
}
