import { useRef, useState } from "react";
import type { JobSpec, ProbeResult } from "@/lib/types";
import { folderLabel, formatDuration } from "@/lib/format";
import { presets } from "@/stores/presets";
import { useStore } from "@/stores/store";
import DestinationPicker from "@/features/downloads/DestinationPicker";
import { cn } from "@/lib/cn";
import { SafeRemoteImage } from "@/components/SafeRemoteImage";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { summarizeUrl } from "@/features/downloads/probe-format";
import {
  isAudioPlaylistType,
  playlistOutputTemplate,
  PLAYLIST_TYPES,
  qualityOptionsForType,
  resolvePlaylistRule,
  type PlaylistChoice,
  type PlaylistMode,
  type PlaylistQuality,
  type PlaylistType,
} from "@/features/downloads/playlist-options";
import { usePlaylistChoices } from "@/features/downloads/use-playlist-choices";

const PLAYLIST_PAGE_SIZE = 50;

interface Props {
  playlist: ProbeResult;
  outputDir: string;
  busy: boolean;
  onQueue: (specs: JobSpec[]) => void;
}

function PlaylistSelect<T extends string>({
  value,
  options,
  disabled,
  className,
  onValueChange,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  disabled?: boolean;
  className?: string;
  onValueChange: (value: T) => void;
}) {
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => onValueChange((next ?? "") as T)}
    >
      <SelectTrigger className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function PlaylistChoiceFields({
  choice,
  presetOptions,
  onChange,
}: {
  choice: PlaylistChoice;
  presetOptions: ReadonlyArray<{ value: string; label: string }>;
  onChange: (patch: Partial<PlaylistChoice>) => void;
}) {
  if (choice.mode === "preset") {
    return (
      <PlaylistSelect
        className="min-h-[34px] w-full min-w-0"
        value={choice.presetId}
        options={presetOptions}
        onValueChange={(presetId) => onChange({ presetId })}
      />
    );
  }

  if (choice.mode === "custom") {
    return (
      <Input
        className="col-span-2 min-h-[34px] w-full min-w-0 rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] text-inherit max-sm:col-span-full"
        value={choice.customFormat}
        placeholder="yt-dlp format, e.g. bv*[height<=720]+ba/b"
        onInput={(event) =>
          onChange({ customFormat: event.currentTarget.value })
        }
      />
    );
  }

  return (
    <>
      <PlaylistSelect
        className="min-h-[34px] w-full min-w-0"
        value={choice.quality}
        options={qualityOptionsForType(choice.type)}
        disabled={isAudioPlaylistType(choice.type)}
        onValueChange={(quality: PlaylistQuality) => onChange({ quality })}
      />
      <PlaylistSelect
        className="min-h-[34px] w-full min-w-0"
        value={choice.type}
        options={PLAYLIST_TYPES}
        onValueChange={(type: PlaylistType) => onChange({ type })}
      />
    </>
  );
}

export default function PlaylistPanel({
  playlist,
  outputDir,
  busy,
  onQueue,
}: Props) {
  const $presets = useStore(presets);
  const choices = usePlaylistChoices(playlist.entries.length);
  const [bulkQuality, setBulkQuality] = useState<PlaylistQuality>("1080");
  const [bulkType, setBulkTypeState] = useState<PlaylistType>("mp4");
  const [bulkPresetId, setBulkPresetId] = useState("");
  const [useSubfolder, setUseSubfolder] = useState(false);
  const [folderName, setFolderName] = useState(() =>
    playlist.title?.trim() ? playlist.title.trim() : "Playlist",
  );
  const [fileTemplate, setFileTemplate] = useState(
    "{index} - %(title)s [%(id)s].%(ext)s",
  );
  const [page, setPage] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const pageCount = Math.ceil(playlist.entries.length / PLAYLIST_PAGE_SIZE);
  const currentPage = Math.min(page, Math.max(0, pageCount - 1));
  const pageStart = currentPage * PLAYLIST_PAGE_SIZE;
  const visibleEntries = playlist.entries.slice(
    pageStart,
    pageStart + PLAYLIST_PAGE_SIZE,
  );

  const presetOptions = (emptyLabel: string) => [
    { value: "", label: emptyLabel },
    ...$presets.map((preset) => ({ value: preset.id, label: preset.name })),
  ];

  function changePage(nextPage: number) {
    setPage(nextPage);
    if (listRef.current) listRef.current.scrollTop = 0;
  }

  function setBulkType(type: PlaylistType) {
    setBulkTypeState(type);
    if (isAudioPlaylistType(type)) setBulkQuality("audio");
    else
      setBulkQuality((previous) => (previous === "audio" ? "1080" : previous));
  }

  function queueSelected() {
    const specs = playlist.entries.flatMap((entry, index) => {
      const choice = choices.choiceAt(index);
      if (!choice.selected) return [];
      const resolved = resolvePlaylistRule(choice, $presets);
      return [
        {
          url: entry.url,
          format: resolved.format,
          outputTemplate: playlistOutputTemplate({
            fallbackTemplate: resolved.outputTemplate,
            requestedTemplate: fileTemplate,
            folderName,
            useSubfolder,
            index,
            total: playlist.entries.length,
          }),
          outputDir: choice.outputDir || outputDir,
          presetId: resolved.presetId,
          extraArgs: resolved.extraArgs,
          title: entry.title,
          playlistItems: null,
          collection: {
            sourceUrl: playlist.originalUrl,
            title: playlist.title,
            index: index + 1,
            total: playlist.entries.length,
          },
        } satisfies JobSpec,
      ];
    });
    onQueue(specs);
  }

  return (
    <section className="mt-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="mt-4 mb-2 text-compact tracking-[0.05em] text-muted uppercase">
            Playlist items
          </h3>
          <p className="m-0 text-compact text-muted">
            {choices.selectedCount} of {playlist.entries.length} selected
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-[0.45rem]">
          <Button
            variant="chip"
            size="toolbar"
            type="button"
            onClick={() => choices.setAllSelected(true)}
          >
            Select all
          </Button>
          <Button
            variant="chip"
            size="toolbar"
            type="button"
            onClick={() => choices.setAllSelected(false)}
          >
            Clear
          </Button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-3 rounded-lg border border-border bg-input/72 p-3 max-sm:items-stretch">
        <div className="flex flex-wrap items-end gap-[0.45rem] max-sm:items-stretch">
          <Label className="text-mini font-semibold tracking-[0.04em] text-muted uppercase flex min-w-[92px] flex-col gap-1 max-sm:flex-[1_1_140px]">
            Quality
            <PlaylistSelect
              className="min-h-[34px]"
              value={bulkQuality}
              options={qualityOptionsForType(bulkType)}
              disabled={isAudioPlaylistType(bulkType)}
              onValueChange={(quality) =>
                setBulkQuality(
                  isAudioPlaylistType(bulkType) ? "audio" : quality,
                )
              }
            />
          </Label>
          <Label className="text-mini font-semibold tracking-[0.04em] text-muted uppercase flex min-w-[92px] flex-col gap-1 max-sm:flex-[1_1_140px]">
            Type
            <PlaylistSelect
              className="min-h-[34px]"
              value={bulkType}
              options={PLAYLIST_TYPES}
              onValueChange={setBulkType}
            />
          </Label>
          <Button
            variant="accent"
            size="toolbar"
            type="button"
            onClick={() =>
              choices.applyRuleToSelected({
                quality: bulkQuality,
                type: bulkType,
              })
            }
          >
            Apply to selected
          </Button>
        </div>
        <div className="flex flex-wrap items-end gap-[0.45rem] max-sm:items-stretch">
          <Label className="text-mini font-semibold tracking-[0.04em] text-muted uppercase flex min-w-[92px] flex-col gap-1 max-sm:flex-[1_1_140px]">
            Preset
            <PlaylistSelect
              className="min-h-[34px]"
              value={bulkPresetId}
              options={presetOptions("Choose preset")}
              onValueChange={setBulkPresetId}
            />
          </Label>
          <Button
            variant="accent"
            size="toolbar"
            type="button"
            onClick={() => choices.applyPresetToSelected(bulkPresetId)}
            disabled={!bulkPresetId}
          >
            Apply preset
          </Button>
        </div>
      </div>

      <div className="mt-3 grid gap-[0.7rem] rounded-lg border border-border bg-input/72 p-3">
        <Label className="flex cursor-pointer items-start gap-[0.55rem] text-muted">
          <Checkbox
            className="mt-[0.2rem]"
            checked={useSubfolder}
            onCheckedChange={setUseSubfolder}
          />
          <span className="grid gap-[0.16rem]">
            <strong className="text-compact text-text">
              Save in a playlist subfolder
            </strong>
            <small className="text-mini text-muted">
              Keep this collection together inside the output directory.
            </small>
          </span>
        </Label>
        <div className="grid grid-cols-2 gap-[0.65rem] max-sm:grid-cols-1">
          {useSubfolder && (
            <Label className="grid gap-1 text-mini font-semibold tracking-[0.04em] text-muted uppercase">
              Folder name
              <Input
                className="min-h-[34px] rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] min-w-0 w-full normal-case tracking-normal text-text"
                dir="auto"
                value={folderName}
                onChange={(event) => setFolderName(event.currentTarget.value)}
                placeholder="Playlist title"
              />
            </Label>
          )}
          <Label className="grid gap-1 text-mini font-semibold tracking-[0.04em] text-muted uppercase">
            File template
            <Input
              className="min-h-[34px] rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] min-w-0 w-full normal-case tracking-normal text-text"
              value={fileTemplate}
              onChange={(event) => setFileTemplate(event.currentTarget.value)}
              placeholder="{index} - %(title)s [%(id)s].%(ext)s"
            />
          </Label>
        </div>
        <p className="m-0 min-w-0 truncate text-mini text-muted">
          Preview:{" "}
          <code className="text-text">
            {playlistOutputTemplate({
              fallbackTemplate: null,
              requestedTemplate: fileTemplate,
              folderName,
              useSubfolder,
              index: 0,
              total: playlist.entries.length,
            })}
          </code>
        </p>
      </div>

      <div
        ref={listRef}
        className="mt-3 max-h-[min(46vh,520px)] overflow-auto rounded-lg border border-border bg-input [scrollbar-gutter:stable]"
        role="group"
        aria-label="Playlist items"
      >
        {visibleEntries.map((entry, pageIndex) => {
          const index = pageStart + pageIndex;
          const choice = choices.choiceAt(index);
          return (
            <article
              className={cn(
                "grid grid-cols-[48px_minmax(0,1fr)] gap-x-3 gap-y-2 border-b border-border px-3 py-[0.65rem] last:border-b-0 [grid-template-areas:'check_main''thumb_main'] has-[.playlist-thumb]:grid-cols-[48px_84px_minmax(0,1fr)] has-[.playlist-thumb]:[grid-template-areas:'check_thumb_main'] max-sm:!grid-cols-[42px_minmax(0,1fr)] max-sm:![grid-template-areas:'check_main']",
                !choice.selected && "opacity-55",
              )}
              key={entry.url + index}
            >
              <Label className="flex min-h-[34px] items-center gap-[0.45rem] text-compact tabular-nums text-muted [grid-area:check]">
                <Checkbox
                  checked={choice.selected}
                  onCheckedChange={(selected) =>
                    choices.updateChoice(index, { selected })
                  }
                />
                <span>{index + 1}</span>
              </Label>
              {entry.thumbnail && (
                <SafeRemoteImage
                  className="playlist-thumb h-12 w-[84px] rounded-md border border-border object-cover [grid-area:thumb] max-sm:hidden"
                  src={entry.thumbnail}
                  alt=""
                />
              )}
              <div className="min-w-0 [grid-area:main]">
                <div
                  className="truncate leading-[1.35] font-semibold"
                  dir="auto"
                >
                  {entry.title ?? summarizeUrl(entry.url)}
                </div>
                <div className="mt-[0.2rem] flex flex-wrap gap-2 text-compact text-muted">
                  {entry.duration != null && (
                    <span>{formatDuration(entry.duration)}</span>
                  )}
                  {entry.uploader && <span>{entry.uploader}</span>}
                </div>
                <div className="mt-2 grid max-w-[540px] grid-cols-[minmax(135px,1.2fr)_minmax(88px,0.7fr)_minmax(88px,0.7fr)] items-center gap-[0.45rem] max-sm:max-w-none max-sm:grid-cols-2">
                  <PlaylistSelect
                    className="min-h-[34px] w-full min-w-0"
                    value={choice.mode}
                    options={[
                      { value: "rule", label: "Quality/type" },
                      { value: "preset", label: "Preset" },
                      { value: "custom", label: "Custom format" },
                    ]}
                    onValueChange={(mode: PlaylistMode) =>
                      choices.updateChoice(index, { mode })
                    }
                  />

                  <PlaylistChoiceFields
                    choice={choice}
                    presetOptions={presetOptions("Default preset")}
                    onChange={(patch) => choices.updateChoice(index, patch)}
                  />

                  <DestinationPicker
                    className="min-w-0"
                    value={choice.outputDir}
                    onChange={(dir) =>
                      choices.updateChoice(index, {
                        outputDir: dir === outputDir ? "" : dir,
                      })
                    }
                    inheritLabel={`Folder: ${folderLabel(outputDir)}`}
                    inheritDir={outputDir}
                    ariaLabel={`Download folder for item ${index + 1}`}
                  />
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {pageCount > 1 && (
        <nav
          className="mt-3 flex items-center justify-center gap-3"
          aria-label="Playlist pages"
        >
          <Button
            variant="outline"
            size="toolbar"
            type="button"
            disabled={currentPage === 0}
            onClick={() => changePage(currentPage - 1)}
          >
            Previous
          </Button>
          <span className="text-compact tabular-nums text-muted">
            Page {currentPage + 1} of {pageCount}
          </span>
          <Button
            variant="outline"
            size="toolbar"
            type="button"
            disabled={currentPage === pageCount - 1}
            onClick={() => changePage(currentPage + 1)}
          >
            Next
          </Button>
        </nav>
      )}

      <div className="sticky bottom-0 z-2 mt-3 flex items-center justify-between gap-3 rounded-lg border border-border bg-[color-mix(in_srgb,var(--panel)_94%,transparent)] px-3 py-[0.65rem] shadow-[0_-10px_24px_color-mix(in_srgb,#000_12%,transparent)]">
        <span className="text-compact font-semibold text-muted">
          {choices.selectedCount} selected
        </span>
        <Button
          size="cta"
          className="self-center"
          onClick={queueSelected}
          disabled={choices.selectedCount === 0 || busy}
        >
          {busy ? "Checking output…" : "Queue selected videos"}
        </Button>
      </div>
    </section>
  );
}
