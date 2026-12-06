import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import type { Settings } from "@/lib/types";
import { settingsSchema } from "@/lib/validation";
import { savePreferences, settings } from "@/stores/settings";

export type SaveStatusValue = "idle" | "saving" | "saved";
export type SaveResult = "saved" | "failed" | "superseded";

// The reason a new download folder cannot be used, if any.
async function outputDirProblem(directory: string): Promise<string | null> {
  const storage = await api.storageCheck(directory);
  return storage.status === "error" ? storage.message : null;
}

export interface SaveView {
  setStatus: (status: SaveStatusValue) => void;
  setOutputDirError: (message: string) => void;
  setSettingsError: (message: string) => void;
}

// Saves a draft once any earlier save has settled, so it compares against
// what was really saved. A save that a newer edit overtakes reports
// "superseded" and leaves the UI to the newer one.
export async function saveSettings(
  draft: Settings,
  {
    previous,
    superseded,
  }: {
    previous: Promise<SaveResult> | undefined;
    superseded: () => boolean;
  },
  view: SaveView,
): Promise<SaveResult> {
  if (previous) await previous;
  if (superseded()) return "superseded";
  const validated = settingsSchema.safeParse(draft);
  if (!validated.success) return "failed";
  const saved = settings.getState();
  if (JSON.stringify(draft) === JSON.stringify(saved)) {
    view.setStatus("idle");
    return "saved";
  }
  const next = validated.data;
  view.setStatus("saving");
  try {
    const folderProblem =
      next.outputDir === saved.outputDir
        ? null
        : await outputDirProblem(next.outputDir);
    if (superseded()) return "superseded";
    if (folderProblem !== null) {
      view.setOutputDirError(folderProblem);
      view.setStatus("idle");
      return "failed";
    }
    await savePreferences(next);
    if (superseded()) return "superseded";
    view.setStatus("saved");
    return "saved";
  } catch (error) {
    if (superseded()) return "superseded";
    view.setSettingsError(errorMessage(error));
    view.setStatus("idle");
    return "failed";
  }
}
