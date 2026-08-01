import { useState } from "react";
import { Button } from "@/components/ui/button";
import PresetEditor from "@/features/settings/PresetEditor";
import type { Preset } from "@/lib/types";

interface Props {
  presets: Preset[];
  onChange: (presets: Preset[]) => void;
}

export default function PresetsSection({ presets, onChange }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);

  function addPreset() {
    const preset = createPreset();
    onChange([...presets, preset]);
    setExpanded((current) => new Set([...current, preset.id]));
  }

  function updatePreset(index: number, preset: Preset) {
    onChange(presets.map((current, position) => (position === index ? preset : current)));
  }

  function removePreset(index: number) {
    const id = presets[index]?.id;
    onChange(presets.filter((_, position) => position !== index));
    if (!id) return;
    setExpanded((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    if (renamingId === id) setRenamingId(null);
  }

  function togglePreset(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <section className="grid gap-4">
      <div className="flex justify-end">
        <Button
          type="button"
          variant="outline"
          className="rounded-lg border border-edge-accent bg-transparent px-[0.95rem] py-[0.72rem] text-accent enabled:hover:bg-accent/12"
          onClick={addPreset}
        >
          Add preset
        </Button>
      </div>
      <div className="grid">
        {presets.map((preset, index) => (
          <PresetEditor
            key={preset.id}
            preset={preset}
            open={expanded.has(preset.id)}
            renaming={renamingId === preset.id}
            onToggle={() => togglePreset(preset.id)}
            onRename={(renaming) => setRenamingId(renaming ? preset.id : null)}
            onChange={(next) => updatePreset(index, next)}
            onRemove={() => removePreset(index)}
          />
        ))}
      </div>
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
