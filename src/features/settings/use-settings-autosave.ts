import { useCallback, useEffect, useRef, useState } from "react";
import type { Settings } from "@/lib/types";
import { settings } from "@/stores/settings";
import {
  type SaveResult,
  type SaveStatusValue,
  type SaveView,
  saveSettings,
} from "./settings-save";

// Typing pauses this long before a change is saved.
const SAVE_DELAY_MS = 400;

interface Autosave {
  status: SaveStatusValue;
  // Call on every edit, before the draft changes.
  markEdited: () => void;
  // Saves an edit still waiting on its delay. "superseded" means another
  // edit arrived meanwhile and the draft is not settled yet.
  flush: () => Promise<SaveResult>;
}

// Cancels a pending save, forgetting it only if it is still the latest.
function clearSaveTimer(saveTimer: { current: number | null }, timer: number) {
  window.clearTimeout(timer);
  if (saveTimer.current === timer) saveTimer.current = null;
}

// Valid changes save on their own shortly after the last edit, one save at
// a time, and only the latest edit's outcome reaches the UI.
export function useSettingsAutosave(
  draft: Settings,
  valid: boolean,
  view: Omit<SaveView, "setStatus">,
): Autosave {
  const [status, setStatus] = useState<SaveStatusValue>("idle");
  const editVersion = useRef(0);
  const saveTimer = useRef<number | null>(null);
  const lastSave = useRef<{
    version: number;
    result: Promise<SaveResult>;
  } | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const saveDraft = useCallback((next: Settings, version: number) => {
    const previous = lastSave.current;
    if (previous?.version === version) return previous.result;
    // A newer edit makes this save's outcome irrelevant to the UI.
    const superseded = () => version !== editVersion.current;
    const result = saveSettings(
      next,
      { previous: previous?.result, superseded },
      {
        setStatus,
        setOutputDirError: (message) =>
          viewRef.current.setOutputDirError(message),
        setSettingsError: (message) =>
          viewRef.current.setSettingsError(message),
      },
    );
    lastSave.current = { version, result };
    return result;
  }, []);

  useEffect(() => {
    const version = editVersion.current;
    if (!version || !valid) return;
    setStatus(
      JSON.stringify(draft) === JSON.stringify(settings.getState())
        ? "idle"
        : "saving",
    );
    const timer = window.setTimeout(() => {
      saveTimer.current = null;
      void saveDraft(draft, version);
    }, SAVE_DELAY_MS);
    saveTimer.current = timer;
    return () => clearSaveTimer(saveTimer, timer);
  }, [draft, saveDraft, valid]);

  async function flush(): Promise<SaveResult> {
    const version = editVersion.current;
    if (!version) return "saved";
    if (saveTimer.current !== null)
      clearSaveTimer(saveTimer, saveTimer.current);
    const result = await saveDraft(draft, version);
    return version === editVersion.current ? result : "superseded";
  }

  return {
    status,
    markEdited: () => {
      editVersion.current++;
    },
    flush,
  };
}
