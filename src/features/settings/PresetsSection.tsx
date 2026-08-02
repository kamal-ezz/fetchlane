import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Accordion } from "@/components/ui/accordion";
import PresetEditor from "@/features/settings/PresetEditor";
import type { Preset } from "@/lib/types";

interface Props {
  presets: Preset[];
  onChange: (presets: Preset[]) => void;
}

export default function PresetsSection({ presets, onChange }: Props) {
  const [expanded, setExpanded] = useState<string[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);

  function addPreset() {
    const preset = createPreset();
    onChange([...presets, preset]);
    setExpanded((current) => [...current, preset.id]);
  }

  function updatePreset(index: number, preset: Preset) {
    onChange(presets.map((current, position) => (position === index ? preset : current)));
  }

  function removePreset(index: number) {
    const id = presets[index]?.id;
    onChange(presets.filter((_, position) => position !== index));
    if (!id) return;
    setExpanded((current) => current.filter((value) => value !== id));
    if (renamingId === id) setRenamingId(null);
  }

  return (
    <section className="grid gap-4">
      <div className="flex justify-end">
        <Button
          type="button"
          variant="accent"
          size="cta"
          onClick={addPreset}
        >
          Add preset
        </Button>
      </div>
      <Accordion
        className="grid"
        value={expanded}
        onValueChange={(value) => setExpanded(value.map(String))}
      >
        {presets.map((preset, index) => (
          <PresetEditor
            key={preset.id}
            preset={preset}
            renaming={renamingId === preset.id}
            onRename={(renaming) => setRenamingId(renaming ? preset.id : null)}
            onChange={(next) => updatePreset(index, next)}
            onRemove={() => removePreset(index)}
          />
        ))}
      </Accordion>
    </section>
  );
}

function createPreset(): Preset {
  return {
    id: crypto.randomUUID(),
    name: "New preset",
    format: "bv*+ba/b",
    outputDir: null,
    outputTemplate: "%(title)s.%(ext)s",
    extraArgs: [],
    subtitles: { mode: "none", langs: "en" },
    sponsorblock: { action: "none", categories: [] },
    postprocessing: {
      embedMetadata: false,
      embedThumbnail: false,
      embedChapters: false,
      writeThumbnail: false,
      writeInfoJson: false,
      splitChapters: false,
      recodeVideo: null,
    },
  };
}
