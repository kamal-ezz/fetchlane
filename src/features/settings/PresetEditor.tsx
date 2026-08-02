import { useEffect, useRef, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import SettingsField from "@/features/settings/SettingsField";
import { cn } from "@/lib/cn";
import type { Preset, RecodeFormat, SponsorBlockCategory } from "@/lib/types";
import { RECODE_FORMATS, SPONSORBLOCK_CATEGORIES } from "@/lib/types";

function asRecodeFormat(value: string | null): RecodeFormat | null {
  return RECODE_FORMATS.find((format) => format === value) ?? null;
}

interface Props {
  preset: Preset;
  renaming: boolean;
  onRename: (renaming: boolean) => void;
  onChange: (preset: Preset) => void;
  onRemove: () => void;
}

const POSTPROCESSING_OPTIONS = [
  ["embedMetadata", "Embed metadata"],
  ["embedThumbnail", "Embed thumbnail"],
  ["embedChapters", "Embed chapters"],
  ["writeThumbnail", "Write thumbnail"],
  ["writeInfoJson", "Write info JSON"],
  ["splitChapters", "Split by chapters"],
] as const;

export default function PresetEditor({
  preset,
  renaming,
  onRename,
  onChange,
  onRemove,
}: Props) {
  const [extraArgsText, setExtraArgsText] = useState(() =>
    preset.extraArgs.join(" "),
  );
  const editingExtraArgs = useRef(false);

  useEffect(() => {
    if (!editingExtraArgs.current) setExtraArgsText(preset.extraArgs.join(" "));
  }, [preset.extraArgs]);

  function patch(next: Partial<Preset>) {
    onChange({ ...preset, ...next });
  }

  function setSponsorBlockCategories(categories: SponsorBlockCategory[]) {
    patch({ sponsorblock: { ...preset.sponsorblock, categories } });
  }

  return (
    <AccordionItem
      value={preset.id}
      className="overflow-hidden data-[panel-open]:border-[color-mix(in_srgb,var(--accent)_36%,var(--border))]"
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-[0.85rem] py-[0.65rem] max-[720px]:grid-cols-[auto_minmax(0,1fr)]">
        <AccordionTrigger aria-label={`Toggle preset: ${preset.name}`} />
        <div className="grid min-w-0 gap-[0.15rem]">
          {renaming ? (
            <Input
              autoFocus
              className="border-transparent bg-transparent px-0 text-base font-bold"
              placeholder="Preset name"
              value={preset.name}
              onBlur={() => onRename(false)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
                if (event.key === "Escape") onRename(false);
              }}
              onChange={(event) => patch({ name: event.currentTarget.value })}
            />
          ) : (
            <span className="truncate text-base font-bold">
              {preset.name || "Untitled preset"}
            </span>
          )}
          <span
            className="truncate text-[0.86rem] text-muted"
            title={presetSummary(preset)}
          >
            {presetSummary(preset)}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-muted"
            onClick={() => onRename(true)}
          >
            Rename
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-10 flex-none text-muted hover:text-danger"
            onClick={onRemove}
            aria-label={`Delete preset: ${preset.name}`}
          >
            ✕
          </Button>
        </div>
      </div>

      <AccordionPanel className="grid gap-4 pb-4">
          <div className="grid grid-cols-2 gap-[0.9rem] max-[720px]:grid-cols-1">
            <SettingsField>
              <span className="font-semibold">Format selector</span>
              <Input
                placeholder="bv*+ba/b"
                value={preset.format}
                onChange={(event) => patch({ format: event.currentTarget.value })}
              />
            </SettingsField>
            <SettingsField>
              <span className="font-semibold">Output template</span>
              <Input
                placeholder="%(title)s [%(id)s].%(ext)s"
                value={preset.outputTemplate ?? ""}
                onChange={(event) =>
                  patch({ outputTemplate: event.currentTarget.value || null })
                }
              />
            </SettingsField>
            <SettingsField className="col-span-full">
              <span className="font-semibold">Extra arguments</span>
              <Input
                placeholder="--merge-output-format mp4"
                value={extraArgsText}
                onFocus={() => {
                  editingExtraArgs.current = true;
                }}
                onChange={(event) => setExtraArgsText(event.currentTarget.value)}
                onBlur={(event) => {
                  editingExtraArgs.current = false;
                  patch({
                    extraArgs: event.currentTarget.value.split(/\s+/).filter(Boolean),
                  });
                }}
              />
            </SettingsField>
          </div>

          <div className="grid grid-cols-2 gap-[0.9rem] max-[720px]:grid-cols-1">
            <div className="grid gap-[0.85rem] border-t border-border pt-4">
              <h5 className="text-[0.83em] font-bold">Subtitles</h5>
              <SettingsField>
                <span className="font-semibold">Mode</span>
                <Select
                  value={preset.subtitles.mode}
                  onValueChange={(value) =>
                    patch({
                      subtitles: {
                        ...preset.subtitles,
                        mode: (value ?? "none") as Preset["subtitles"]["mode"],
                      },
                    })
                  }
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    <SelectItem value="embed">Embed</SelectItem>
                    <SelectItem value="write">Write file</SelectItem>
                    <SelectItem value="auto-embed">Auto-generated + embed</SelectItem>
                    <SelectItem value="auto-write">Auto-generated + write</SelectItem>
                  </SelectContent>
                </Select>
              </SettingsField>
              <SettingsField>
                <span className="font-semibold">Languages</span>
                <Input
                  placeholder="en,en.*"
                  value={preset.subtitles.langs}
                  disabled={preset.subtitles.mode === "none"}
                  onChange={(event) =>
                    patch({
                      subtitles: {
                        ...preset.subtitles,
                        langs: event.currentTarget.value,
                      },
                    })
                  }
                />
              </SettingsField>
            </div>

            <div className="grid gap-[0.85rem] border-t border-border pt-4">
              <h5 className="text-[0.83em] font-bold">SponsorBlock</h5>
              <SettingsField>
                <span className="font-semibold">Action</span>
                <Select
                  value={preset.sponsorblock.action}
                  onValueChange={(value) =>
                    patch({
                      sponsorblock: {
                        ...preset.sponsorblock,
                        action: (value ?? "none") as Preset["sponsorblock"]["action"],
                      },
                    })
                  }
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Off</SelectItem>
                    <SelectItem value="mark">Mark chapters</SelectItem>
                    <SelectItem value="remove">Remove segments</SelectItem>
                  </SelectContent>
                </Select>
              </SettingsField>
              {preset.sponsorblock.action !== "none" && (
                <ToggleGroup
                  multiple
                  aria-label="SponsorBlock categories"
                  className="gap-[0.6rem]"
                  value={preset.sponsorblock.categories}
                  onValueChange={setSponsorBlockCategories}
                >
                  {SPONSORBLOCK_CATEGORIES.map((category) => (
                    <ToggleGroupItem
                      key={category}
                      value={category}
                      className={cn(
                        buttonVariants({ variant: "outline", size: "toolbar" }),
                        "rounded-full capitalize data-[pressed]:border-edge-accent data-[pressed]:bg-accent/12 data-[pressed]:text-accent",
                      )}
                    >
                      {category}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              )}
            </div>
          </div>

          <div className="grid gap-4 border-t border-border pt-4">
            <div className="flex items-start justify-between gap-4 max-[720px]:flex-col max-[720px]:items-stretch">
              <h5 className="text-[0.83em] font-bold">Post-processing</h5>
              <SettingsField className="max-w-[220px]">
                <span className="font-semibold">Recode video</span>
                <Select
                  value={preset.postprocessing.recodeVideo ?? ""}
                  onValueChange={(value) =>
                    patch({
                      postprocessing: {
                        ...preset.postprocessing,
                        recodeVideo: asRecodeFormat(value),
                      },
                    })
                  }
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">Don't recode</SelectItem>
                    {RECODE_FORMATS.map((format) => (
                      <SelectItem key={format} value={format}>
                        {format}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </SettingsField>
            </div>
            <div className="grid grid-cols-3 gap-[0.6rem] max-[720px]:grid-cols-1">
              {POSTPROCESSING_OPTIONS.map(([key, label]) => (
                <Label
                  key={key}
                  className="flex min-h-[46px] items-center gap-[0.55rem] py-[0.65rem]"
                >
                  <Checkbox
                    checked={preset.postprocessing[key]}
                    onCheckedChange={(checked) =>
                      patch({
                        postprocessing: {
                          ...preset.postprocessing,
                          [key]: checked,
                        },
                      })
                    }
                  />
                  <span>{label}</span>
                </Label>
              ))}
            </div>
          </div>
      </AccordionPanel>
    </AccordionItem>
  );
}

function presetSummary(preset: Preset): string {
  const parts = [preset.format || "—"];
  if (preset.subtitles.mode !== "none") {
    parts.push(
      `subs: ${preset.subtitles.mode} (${preset.subtitles.langs || "en"})`,
    );
  }
  if (
    preset.sponsorblock.action !== "none" &&
    preset.sponsorblock.categories.length
  ) {
    parts.push(`SB ${preset.sponsorblock.action}`);
  }
  const processing: string[] = [];
  if (preset.postprocessing.embedMetadata) processing.push("meta");
  if (preset.postprocessing.embedThumbnail) processing.push("thumb");
  if (preset.postprocessing.embedChapters) processing.push("chapters");
  if (preset.postprocessing.writeThumbnail) processing.push("+thumb");
  if (preset.postprocessing.writeInfoJson) processing.push("+json");
  if (preset.postprocessing.splitChapters) processing.push("split");
  if (preset.postprocessing.recodeVideo) {
    processing.push(`→ ${preset.postprocessing.recodeVideo}`);
  }
  if (processing.length) parts.push(processing.join(", "));
  return parts.join(" · ");
}
