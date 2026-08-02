import type { ExtractionResult } from "@/lib/types";
import { createStore } from "@/stores/store";

export interface DownloadDraft {
  url: string;
  probe: ExtractionResult | null;
}

export const downloadDraft = createStore<DownloadDraft>({
  url: "",
  probe: null,
});

export function setDraftUrl(url: string): void {
  downloadDraft.update((draft) => ({ ...draft, url }));
}

export function setDraftProbe(probe: ExtractionResult | null): void {
  downloadDraft.update((draft) => ({ ...draft, probe }));
}
