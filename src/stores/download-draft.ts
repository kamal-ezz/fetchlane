import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import type { ExtractionResult } from "@/lib/types";
import { httpUrlError } from "@/lib/url-validation";
import { createStore } from "@/stores/store";

export interface DownloadDraft {
  url: string;
  probe: ExtractionResult | null;
  checking: boolean;
  error: string | null;
}

let latestCheck = 0;

export const downloadDraft = createStore<DownloadDraft>({
  url: "",
  probe: null,
  checking: false,
  error: null,
});

export function setDraftUrl(url: string): void {
  const draft = downloadDraft.getState();
  if (url.trim() === draft.url.trim()) {
    downloadDraft.replace({ ...draft, url });
    return;
  }
  latestCheck++;
  if (draft.checking) void api.cancelProbe().catch(() => {});
  downloadDraft.replace({ url, probe: null, checking: false, error: null });
}

export function setDraftProbe(probe: ExtractionResult | null): void {
  downloadDraft.replace((draft) => ({ ...draft, probe }));
}

export async function checkDraftUrl(): Promise<void> {
  const draft = downloadDraft.getState();
  const url = draft.url.trim();
  if (!url || draft.checking) return;
  const check = ++latestCheck;
  const error = httpUrlError(url);
  downloadDraft.replace({ ...draft, probe: null, checking: !error, error });
  if (error) return;
  try {
    const probe = await api.probeUrl(url);
    if (check === latestCheck)
      downloadDraft.replace((current) => ({
        ...current,
        checking: false,
        probe,
      }));
  } catch (cause) {
    if (check === latestCheck)
      downloadDraft.replace((current) => ({
        ...current,
        checking: false,
        error: errorMessage(cause),
      }));
  }
}
