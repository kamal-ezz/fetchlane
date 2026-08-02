import { useMemo, useState } from "react";
import {
  createPlaylistChoice,
  createPlaylistChoices,
  isAudioPlaylistType,
  normalizePlaylistRule,
  type PlaylistChoice,
  type PlaylistQuality,
  type PlaylistType,
} from "@/features/downloads/playlist-options";

export interface PlaylistChoices {
  choiceAt: (index: number) => PlaylistChoice;
  selectedCount: number;
  updateChoice: (index: number, patch: Partial<PlaylistChoice>) => void;
  setAllSelected: (selected: boolean) => void;
  applyRuleToSelected: (rule: {
    quality: PlaylistQuality;
    type: PlaylistType;
  }) => void;
  applyPresetToSelected: (presetId: string) => void;
}

function playlistKey(index: number): string {
  return String(index);
}

function readChoice(
  source: Record<string, PlaylistChoice>,
  index: number,
): PlaylistChoice {
  return normalizePlaylistRule(
    source[playlistKey(index)] ?? createPlaylistChoice(),
  );
}

export function usePlaylistChoices(count: number): PlaylistChoices {
  const [choices, setChoices] = useState<Record<string, PlaylistChoice>>(() =>
    createPlaylistChoices(count),
  );

  function patchSelected(
    patch: (choice: PlaylistChoice) => PlaylistChoice,
  ): void {
    setChoices((previous) => {
      const next = { ...previous };
      for (let index = 0; index < count; index++) {
        const current = readChoice(previous, index);
        if (!current.selected) continue;
        next[playlistKey(index)] = patch(current);
      }
      return next;
    });
  }

  const selectedCount = useMemo(() => {
    let total = 0;
    for (let index = 0; index < count; index++) {
      if (readChoice(choices, index).selected) total++;
    }
    return total;
  }, [choices, count]);

  return {
    choiceAt: (index) => readChoice(choices, index),
    selectedCount,
    updateChoice: (index, patch) => {
      setChoices((previous) => ({
        ...previous,
        [playlistKey(index)]: normalizePlaylistRule({
          ...readChoice(previous, index),
          ...patch,
        }),
      }));
    },
    setAllSelected: (selected) => {
      setChoices((previous) => {
        const next = { ...previous };
        for (let index = 0; index < count; index++) {
          next[playlistKey(index)] = {
            ...readChoice(previous, index),
            selected,
          };
        }
        return next;
      });
    },
    applyRuleToSelected: ({ quality, type }) => {
      patchSelected((choice) => ({
        ...choice,
        mode: "rule",
        quality: isAudioPlaylistType(type) ? "audio" : quality,
        type,
      }));
    },
    applyPresetToSelected: (presetId) => {
      patchSelected((choice) => ({ ...choice, mode: "preset", presetId }));
    },
  };
}
