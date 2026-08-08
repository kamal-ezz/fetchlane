import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { usePlaylistChoices } from "@/features/downloads/use-playlist-choices";

function choices(count = 3) {
  return renderHook(() => usePlaylistChoices(count));
}

describe("usePlaylistChoices", () => {
  it("selects every entry by default", () => {
    expect(choices().result.current.selectedCount).toBe(3);
  });

  it("toggles all entries at once", () => {
    const { result } = choices();

    act(() => result.current.setAllSelected(false));
    expect(result.current.selectedCount).toBe(0);

    act(() => result.current.setAllSelected(true));
    expect(result.current.selectedCount).toBe(3);
  });

  it("applies a bulk rule only to selected entries", () => {
    const { result } = choices();

    act(() => result.current.updateChoice(1, { selected: false }));
    act(() =>
      result.current.applyRuleToSelected({ quality: "720", type: "webm" }),
    );

    expect(result.current.choiceAt(0)).toMatchObject({
      mode: "rule",
      quality: "720",
      type: "webm",
    });
    expect(result.current.choiceAt(1)).toMatchObject({
      mode: "rule",
      quality: "1080",
      type: "mp4",
    });
    expect(result.current.choiceAt(2).quality).toBe("720");
  });

  it("forces audio quality when a bulk audio type is applied", () => {
    const { result } = choices();

    act(() =>
      result.current.applyRuleToSelected({ quality: "1080", type: "mp3" }),
    );

    expect(result.current.choiceAt(0)).toMatchObject({
      quality: "audio",
      type: "mp3",
    });
  });

  it("switches selected entries to a preset", () => {
    const { result } = choices();

    act(() => result.current.updateChoice(2, { selected: false }));
    act(() => result.current.applyPresetToSelected("best-720p"));

    expect(result.current.choiceAt(0)).toMatchObject({
      mode: "preset",
      presetId: "best-720p",
    });
    expect(result.current.choiceAt(2).mode).toBe("rule");
  });

  it("normalizes a per-entry audio type on update", () => {
    const { result } = choices();

    act(() => result.current.updateChoice(0, { type: "m4a" }));

    expect(result.current.choiceAt(0).quality).toBe("audio");
  });
});
