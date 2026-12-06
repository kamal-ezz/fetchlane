import { useCallback, useState } from "react";
import {
  createPlaylistChoice,
  type DownloadQualityOptions,
  type PlaylistChoice,
} from "./playlist-options";

export function usePlaylistChoices(
  count: number,
  quality: DownloadQualityOptions,
) {
  const [choices, setChoices] = useState(() =>
    Array.from({ length: count }, () => createPlaylistChoice(quality)),
  );

  // Stable, so memoized playlist items skip re-rendering. Unchanged choices
  // keep their identity for the same reason.
  const updateChoice = useCallback(
    (index: number, patch: Partial<PlaylistChoice>) => {
      setChoices((previous) =>
        previous.map((choice, i) =>
          i === index ? { ...choice, ...patch } : choice,
        ),
      );
    },
    [],
  );
  const setAllSelected = useCallback((selected: boolean) => {
    setChoices((previous) =>
      previous.map((choice) =>
        choice.selected === selected ? choice : { ...choice, selected },
      ),
    );
  }, []);
  const applyRuleToSelected = useCallback((options: DownloadQualityOptions) => {
    setChoices((previous) =>
      previous.map((choice) =>
        choice.selected ? { ...choice, ...options, mode: "rule" } : choice,
      ),
    );
  }, []);

  return {
    choiceAt: (index: number) => choices[index],
    selectedCount: choices.filter((choice) => choice.selected).length,
    updateChoice,
    setAllSelected,
    applyRuleToSelected,
  };
}
